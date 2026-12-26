/*
	Read Aloud BYOK — Cloudflare Workers AI provider.  Run with:  node test/check-cloudflare.js

	Two payload families share one route: Aura answers raw mp3 bytes, MeloTTS answers JSON
	around base64 WAV, and Cloudflare answers 5xx intermittently — so a server error is
	retried once and a 4xx never is. These checks hold that down, together with the
	"model|speaker" voice-id scheme and the static speaker catalog.
*/

const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = path.join(__dirname, '..');

let checks = 0;
let failures = 0;
function check(label, actual, expected) {
	checks++;
	let ok = JSON.stringify(actual) === JSON.stringify(expected);
	if (!ok) {
		failures++;
		console.log(`  FAIL  ${label}\n        expected ${JSON.stringify(expected)}\n        got      ${JSON.stringify(actual)}`);
	}
	else {
		console.log(`  ok    ${label}`);
	}
}

const MP3 = Buffer.from([0x49, 0x44, 0x33, 0x01]);
const WAV = Buffer.from([0x52, 0x49, 0x46, 0x46]);

function makeSandbox(state) {
	const sandbox = {
		console,
		Blob,
		atob: (s) => Buffer.from(s, 'base64').toString('binary'),
		PathUtils: { join: (...p) => p.join('/') },
		Zotero: {
			Prefs: { get: k => state.prefs[k], set: (k, v) => { state.prefs[k] = v; } },
			Profile: { dir: '/tmp/profile' },
			HTTP: { request: (method, url, opts) => state.request(method, url, opts) },
			Utilities: { setTimeout: (fn, ms) => setTimeout(fn, ms) },
			logError: () => {},
			debug: () => {}
		}
	};
	vm.createContext(sandbox);
	vm.runInContext(fs.readFileSync(path.join(ROOT, 'src', 'lib', 'byok-tts.js'), 'utf8'), sandbox);
	return sandbox;
}

function basePrefs() {
	return {
		'extensions.zotero.byokTTS.enabled': true,
		'extensions.zotero.byokTTS.provider': 'cloudflare',
		'extensions.zotero.byokTTS.apiKey': 'test-token',
		'extensions.zotero.byokTTS.cfAccountId': 'acct123',
		'extensions.zotero.byokTTS.model': '',
		'extensions.zotero.byokTTS.baseUrl': '',
		'extensions.zotero.byokTTS.stylePrompt': '',
		'extensions.zotero.byokTTS.styleMode': 'prepend',
		'extensions.zotero.byokTTS.extraBody': '',
		'extensions.zotero.byokTTS.voices': '[]'
	};
}

(async () => {
	console.log('Aura: raw mp3 body, {text, speaker} payload');
	{
		let state = { prefs: basePrefs(), last: null };
		state.request = async (method, url, opts) => {
			state.last = { method, url, headers: opts.headers, body: JSON.parse(opts.body), responseType: opts.responseType };
			return { response: new Blob([MP3], { type: 'audio/mpeg' }) };
		};
		let T = makeSandbox(state).Zotero.BYOKTTS;
		let blob = await T.synthesize('hello', { id: '@cf/deepgram/aura-2-en|luna' }, 'en');
		check('posts to the account run route',
			state.last.url, 'https://api.cloudflare.com/client/v4/accounts/acct123/ai/run/@cf/deepgram/aura-2-en');
		check('bearer token', state.last.headers.Authorization, 'Bearer test-token');
		check('aura payload is {text, speaker}', state.last.body, { text: 'hello', speaker: 'luna' });
		check('blob response requested', state.last.responseType, 'blob');
		check('raw mp3 bytes pass through', Buffer.from(await blob.arrayBuffer()).equals(MP3), true);
	}

	console.log('\nMeloTTS: {prompt, lang} payload, base64 WAV in JSON');
	{
		let state = { prefs: basePrefs() };
		state.request = async (method, url, opts) => {
			state.body = JSON.parse(opts.body);
			return { response: { result: { audio: WAV.toString('base64') } } };
		};
		let T = makeSandbox(state).Zotero.BYOKTTS;
		let blob = await T.synthesize('你好', { id: '@cf/myshell-ai/melotts|zh' }, 'zh');
		check('melotts payload is {prompt, lang}', state.body, { prompt: '你好', lang: 'zh' });
		check('base64 WAV becomes a wav blob', blob.type, 'audio/wav');
		check('wav bytes survive the round trip', Buffer.from(await blob.arrayBuffer()).equals(WAV), true);
	}

	console.log('\n5xx is retried once, 4xx is not');
	{
		let state = { prefs: basePrefs(), calls: 0 };
		state.request = async () => {
			state.calls++;
			if (state.calls === 1) throw Object.assign(new Error('boom'), { status: 503 });
			return { response: new Blob([MP3], { type: 'audio/mpeg' }) };
		};
		let T = makeSandbox(state).Zotero.BYOKTTS;
		await T.synthesize('hello', { id: '@cf/deepgram/aura-1|luna' }, 'en');
		check('one retry after a 5xx', state.calls, 2);

		state = { prefs: basePrefs(), calls: 0 };
		state.request = async () => {
			state.calls++;
			throw Object.assign(new Error('nope'), { status: 401 });
		};
		T = makeSandbox(state).Zotero.BYOKTTS;
		let status = 0;
		try { await T.synthesize('hello', { id: '@cf/deepgram/aura-1|luna' }, 'en'); }
		catch (e) { status = e.status; }
		check('a 401 is not retried', state.calls, 1);
		check('the 401 surfaces', status, 401);
	}

	console.log('\nvoice ids and the missing account ID');
	{
		let state = { prefs: basePrefs() };
		state.request = async () => ({ response: new Blob([MP3], { type: 'audio/mpeg' }) });
		let T = makeSandbox(state).Zotero.BYOKTTS;
		let message = '';
		try { await T.synthesize('hello', { id: 'not-a-cf-id' }, 'en'); }
		catch (e) { message = e.message; }
		check('an id without a model part is refused', /Not a Cloudflare voice id/.test(message), true);

		state.prefs['extensions.zotero.byokTTS.cfAccountId'] = '';
		message = '';
		try { await T.synthesize('hello', { id: '@cf/myshell-ai/melotts|en' }, 'en'); }
		catch (e) { message = e.message; }
		check('a missing account ID is refused before any request', /account ID is not configured/i.test(message), true);
	}

	console.log('\nthe speaker catalog');
	{
		let state = { prefs: basePrefs() };
		state.request = async () => { throw new Error('the catalog needs no network'); };
		let T = makeSandbox(state).Zotero.BYOKTTS;
		let voices = await T.fetchRemoteVoices();
		check('66 documented voices', voices.length, 66);
		check('every id carries its model', voices.every(v => v.id.includes('|')), true);
		check('meloTTS languages are the four that answer',
			voices.filter(v => v.id.startsWith('@cf/myshell-ai')).map(v => v.id.split('|')[1]),
			['en', 'zh', 'ja', 'ko']);
	}

	console.log(failures ? `\n${failures} of ${checks} checks failed` : `\n${checks}/${checks} checks passed`);
	process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });