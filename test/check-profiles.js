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

	console.log('\nEach provider profile is a voice-menu group with a divider between them');
	{
		let state = { prefs: basePrefs() };
		let profiles = ['pa', 'pb', 'pc', 'pd'].map((id, i) => ({
			id, name: id.toUpperCase(), enabled: true, provider: 'openai',
			voices: [{ id: 'v' + i, label: 'Voice ' + i, locales: ['en'] }]
		}));
		state.prefs['extensions.zotero.byokTTS.profiles'] = JSON.stringify(profiles);
		let T = makeSandbox(state).Zotero.BYOKTTS;
		let configs = T.buildCatalog().premium;
		check('one config per enabled profile', configs.length, 4);
		check('each config carries only its profile\'s voice',
			configs.map(c => Object.keys(c.voices)),
			[['byok:pa:v0'], ['byok:pb:v1'], ['byok:pc:v2'], ['byok:pd:v3']]);
		let values = configs.map(c => c.creditsPerMinute);
		check('all separator values are falsy so no credits UI appears',
			values.every(v => !v), true);
		check('adjacent groups use strictly different values',
			values.every((v, i) => i === 0 || v !== values[i - 1]), true);

		// Mirror Zotero's buildVoiceOptions: sort by creditsPerMinute ?? -1, divider on change.
		let sorted = configs.slice().sort((a, b) =>
			(a.creditsPerMinute ?? -1) - (b.creditsPerMinute ?? -1));
		let dividers = 0;
		for (let i = 1; i < sorted.length; i++) {
			if (sorted[i].creditsPerMinute !== sorted[i - 1].creditsPerMinute) dividers++;
		}
		check('the native menu gets a divider between every adjacent provider',
			dividers, 3);
		check('sorting keeps the configured profile order', sorted.map(c => Object.keys(c.voices)[0]),
			['byok:pa:v0', 'byok:pb:v1', 'byok:pc:v2', 'byok:pd:v3']);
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

	console.log('\nOpenAI-compatible profiles use their own key, format and endpoint');
	{
		let state = { prefs: basePrefs(), last: null };
		state.prefs['extensions.zotero.byokTTS.format'] = 'mp3';
		state.prefs['extensions.zotero.byokTTS.profiles'] = JSON.stringify([
			{ id: 'pa', name: 'OpenAI', enabled: true, provider: 'openai',
			  apiKey: 'profile-key', baseUrl: 'https://tts.example/v1', model: 'tts-local',
			  format: 'mp3', voices: [] }
		]);
		state.request = async (method, url, opts) => {
			state.last = { url, headers: opts.headers, body: JSON.parse(opts.body) };
			return { response: new Blob([MP3], { type: 'audio/mpeg' }) };
		};
		let T = makeSandbox(state).Zotero.BYOKTTS;
		await T.synthesize('hi', { id: 'nova', profile: 'pa' }, 'en');
		check('profile key is sent instead of the global key',
			state.last.headers.Authorization, 'Bearer profile-key');
		check('profile base URL and model are used',
			[state.last.url, state.last.body.model],
			['https://tts.example/v1/audio/speech', 'tts-local']);
	}

	console.log('\nCustom endpoint profiles keep their own request template');
	{
		let state = { prefs: basePrefs(), last: null };
		state.prefs['extensions.zotero.byokTTS.custom.url'] = 'https://global.invalid/tts';
		state.prefs['extensions.zotero.byokTTS.profiles'] = JSON.stringify([
			{ id: 'pc', name: 'Custom', enabled: true, provider: 'custom',
			  apiKey: 'custom-key', model: 'custom-model',
			  custom: {
			    method: 'POST',
			    url: 'https://custom.example/tts?lang={{lang}}',
			    headers: '{"Authorization":"Bearer {{key}}","X-Text":"{{text}}"}',
			    body: '{"text":"{{text}}","voice":"{{voice}}","model":"{{model}}"}',
			    audioPath: '', mimeType: 'audio/mpeg', pcmSampleRate: '0'
			  },
			  voices: [] }
		]);
		state.request = async (method, url, opts) => {
			state.last = { url, headers: opts.headers, body: JSON.parse(opts.body) };
			return { response: new Blob([MP3], { type: 'audio/mpeg' }) };
		};
		let T = makeSandbox(state).Zotero.BYOKTTS;
		await T.synthesize('hello world', { id: 'v1', profile: 'pc' }, 'de');
		check('profile custom URL wins over the global one', state.last.url,
			'https://custom.example/tts?lang=de');
		check('profile custom headers substitute the profile key',
			state.last.headers.Authorization, 'Bearer custom-key');
		check('{{text}} in headers is substituted', state.last.headers['X-Text'], 'hello world');
		check('custom body uses the profile model', state.last.body.model, 'custom-model');
	}

	console.log('\nModel discovery falls back to provider base URLs');
	{
		let state = { prefs: basePrefs(), last: null };
		state.request = async (method, url) => {
			state.last = url;
			return { response: { data: [{ id: 'tts-1' }] } };
		};
		let T = makeSandbox(state).Zotero.BYOKTTS;
		let models = await T.fetchRemoteModels({ provider: 'openai', apiKey: 'k', baseUrl: '' });
		check('empty profile base URL defaults to OpenAI', state.last,
			'https://api.openai.com/v1/models');
		check('speech models are filtered from the listing', models.map(m => m.id), ['tts-1']);

		state.last = null;
		state.prefs['extensions.zotero.byokTTS.profiles'] = '[]';
		state.request = async (method, url) => {
			state.last = url;
			return { response: { data: [{ id: 'google/gemini-3.1-flash-tts-preview' }] } };
		};
		T = makeSandbox(state).Zotero.BYOKTTS;
		await T.fetchRemoteModels({ provider: 'openrouter', apiKey: 'k', baseUrl: '' });
		check('empty OpenRouter base URL defaults to OpenRouter', state.last,
			'https://openrouter.ai/api/v1/models?output_modalities=speech');
	}

	console.log('\nDeleted profiles do not resurrect the migrated legacy list');
	{
		let state = { prefs: basePrefs() };
		state.prefs['extensions.zotero.byokTTS.profilesMigrated'] = true;
		let T = makeSandbox(state).Zotero.BYOKTTS;
		check('no profiles after migration means no voices', T.getVoices(), []);
	}

	console.log(failures ? `\n${failures} of ${checks} checks failed` : `\n${checks}/${checks} checks passed`);
	process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });