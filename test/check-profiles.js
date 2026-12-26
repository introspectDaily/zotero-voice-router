/*
	Zotero Voice Router — provider profiles.  Run with:  node test/check-profiles.js

	Profiles let several connections coexist: each with its own enable switch, key and voice
	list, and the reader's picker merges the voices of every enabled one. These checks hold
	down the resolution order (profile fields, then globals), the namespaced voice ids that
	keep two profiles' identically named voices apart, and the migration that lifts a
	pre-profile installation into profile #1 without losing it.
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

const MP3 = Buffer.from([0x49, 0x44, 0x33]);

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
			logError: (e) => console.error('logError:', e.message || e),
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
		'extensions.zotero.byokTTS.provider': 'xiaomi',
		'extensions.zotero.byokTTS.baseUrl': '',
		'extensions.zotero.byokTTS.apiKey': 'global-key',
		'extensions.zotero.byokTTS.model': '',
		'extensions.zotero.byokTTS.cfAccountId': '',
		'extensions.zotero.byokTTS.profiles': '[]',
		'extensions.zotero.byokTTS.stylePrompt': '',
		'extensions.zotero.byokTTS.styleMode': 'prepend',
		'extensions.zotero.byokTTS.extraBody': '',
		'extensions.zotero.byokTTS.voices': JSON.stringify([
			{ id: 'legacy', label: 'Legacy', locales: ['en'] }
		])
	};
}

(async () => {
	console.log('migration lifts the global form into profile #1');
	{
		let state = { prefs: basePrefs() };
		let T = makeSandbox(state).Zotero.BYOKTTS;
		let profiles = T.migrateToProfiles('MiMo');
		check('one profile created', profiles.length, 1);
		check('carries the global provider', profiles[0].provider, 'xiaomi');
		check('carries the global key', profiles[0].apiKey, 'global-key');
		check('carries the global voices', profiles[0].voices.map(v => v.id), ['legacy']);
		check('a second call changes nothing', T.migrateToProfiles('again').length, 1);
	}

	console.log('\nthe picker merges enabled profiles only');
	{
		let state = { prefs: basePrefs() };
		state.prefs['extensions.zotero.byokTTS.profiles'] = JSON.stringify([
			{ id: 'pa', name: 'A', enabled: true, provider: 'xiaomi', apiKey: 'ka',
			  voices: [{ id: 'v1', label: 'V1', locales: ['zh'] }] },
			{ id: 'pb', name: 'B', enabled: false, provider: 'openai', apiKey: 'kb',
			  voices: [{ id: 'v2', label: 'V2', locales: ['en'] }] }
		]);
		let T = makeSandbox(state).Zotero.BYOKTTS;
		let voices = T.getVoices();
		check('the disabled profile contributes nothing', voices.map(v => v.id), ['v1']);
		check('voices carry their profile', voices[0].profile, 'pa');
		check('the legacy global list is ignored while profiles exist',
			voices.some(v => v.id === 'legacy'), false);

		let catalog = T.buildCatalog();
		let ids = Object.keys(catalog.premium[0].voices);
		check('catalog ids are namespaced per profile', ids, ['byok:pa:v1']);

		let resolved = T.getVoiceByID('byok:pa:v1');
		check('a namespaced id resolves back to its profile voice',
			resolved && resolved.profile + ':' + resolved.id, 'pa:v1');
		let legacyResolved = T.getVoiceByID('byok:legacy');
		check('a legacy id still resolves when profiles exist? no — profiles win', legacyResolved, null);
	}

	console.log('\nwithout profiles the legacy list still works');
	{
		let state = { prefs: basePrefs() };
		let T = makeSandbox(state).Zotero.BYOKTTS;
		check('legacy voices', T.getVoices().map(v => v.id), ['legacy']);
		check('legacy ids carry no namespace', T.voiceCatalogID(T.getVoices()[0]), 'byok:legacy');
	}

	console.log('\ncfgFor resolves profile fields over globals');
	{
		let state = { prefs: basePrefs() };
		state.prefs['extensions.zotero.byokTTS.profiles'] = JSON.stringify([
			{ id: 'pa', name: 'A', enabled: true, provider: 'xiaomi', apiKey: 'ka',
			  model: 'mimo-v2.5-tts-voiceclone', voices: [] }
		]);
		let T = makeSandbox(state).Zotero.BYOKTTS;
		let cfg = T.cfgFor({ id: 'x', profile: 'pa' });
		check('the profile key wins', cfg.apiKey, 'ka');
		check('the profile model wins', cfg.model, 'mimo-v2.5-tts-voiceclone');
		check('an absent profile field stays empty (provider default applies)', cfg.baseUrl, '');
		check('a profile never borrows the global key of another provider', cfg.apiKey !== 'global-key', true);
		check('no profile means the globals', T.cfgFor(null).apiKey, 'global-key');
	}

	console.log('\nswitching every profile off leaves no voices behind');
	{
		let state = { prefs: basePrefs() };
		state.prefs['extensions.zotero.byokTTS.profiles'] = JSON.stringify([
			{ id: 'pa', name: 'A', enabled: false, provider: 'xiaomi', voices: [{ id: 'v1', label: 'V1' }] }
		]);
		let T = makeSandbox(state).Zotero.BYOKTTS;
		check('no enabled profile means no voices, not the legacy list', T.getVoices(), []);
		check('and the reader is not enabled', T.isEnabled(), false);
	}

	console.log('\nsynthesis follows the voice\'s own profile');
	{
		let state = { prefs: basePrefs(), last: null };
		state.prefs['extensions.zotero.byokTTS.profiles'] = JSON.stringify([
			{ id: 'pa', name: 'A', enabled: true, provider: 'xiaomi',
			  apiKey: 'profile-key', baseUrl: 'https://profile.example/v1', voices: [] }
		]);
		state.request = async (method, url, opts) => {
			state.last = { url, headers: opts.headers, body: JSON.parse(opts.body) };
			return { response: { choices: [{ message: { audio: { data: MP3.toString('base64') } } }] } };
		};
		let T = makeSandbox(state).Zotero.BYOKTTS;
		await T.synthesize('hi', { id: '冰糖', profile: 'pa' }, 'zh');
		check('the profile baseUrl is used', state.last.url, 'https://profile.example/v1/chat/completions');
		check('the profile key is used', state.last.headers.Authorization, 'Bearer profile-key');

		state.last = null;
		state.prefs['extensions.zotero.byokTTS.baseUrl'] = 'https://global.example/v1';
		await T.synthesize('hi', { id: '冰糖' }, 'zh');
		check('a voice without a profile uses the global connection', state.last.url,
			'https://global.example/v1/chat/completions');
	}

	console.log('\nLoad voices answers from the profile\'s own provider');
	{
		// the global provider is openai; the profile is cloudflare. Dispatching on the global
		// provider sent the profile's key to the OpenAI branch, which is the reported bug
		let state = { prefs: basePrefs(), last: null, sent: [] };
		state.prefs['extensions.zotero.byokTTS.provider'] = 'openai';
		state.request = async (method, url) => { state.sent.push(url); throw new Error('no network in tests'); };
		let T = makeSandbox(state).Zotero.BYOKTTS;
		let voices = await T.fetchRemoteVoices({ provider: 'cloudflare', apiKey: 'cf-key', cfAccountId: 'acct', baseUrl: '' });
		check('the cloudflare catalogue is returned for a cloudflare profile',
			voices.length > 0 && voices.every(v => v.id.startsWith('@cf/')), true);
		check('no request left the process', state.sent, []);
	}

	console.log(failures ? `\n${failures} of ${checks} checks failed` : `\n${checks}/${checks} checks passed`);
	process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });