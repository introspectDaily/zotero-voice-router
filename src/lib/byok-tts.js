/*
	Zotero Voice Router — routes Zotero's built-in Read Aloud through a user-supplied TTS API.

	Zotero's reader asks the parent process for voices and audio through
	Zotero.Sync.APIClient.prototype.getReadAloudVoices/getReadAloudAudio. We wrap those two
	methods: our voices get merged into the catalog the reader receives, and any request for
	one of them is answered by the user's own provider instead of api.zotero.org. Everything
	else (segmentation, prefetching, the parent-side audio cache, playback speed, sentence
	highlighting) is untouched Zotero code.
*/

Zotero.BYOKTTS = new function () {
	const PREF = 'extensions.zotero.byokTTS.';
	const PREFIX = 'byok:';
	const ENABLED_VOICES_PATH = PathUtils.join(Zotero.Profile.dir, 'readAloudEnabledVoices.json');

	// The built-in voices of mimo-v2.5-tts, from the platform's documentation (language and gender
	// per voice; mimo_default resolves to 冰糖 on the China cluster and Mia elsewhere). MiMo
	// publishes no voice-list endpoint, so this is also what "Load voices" offers for the provider.
	const XIAOMI_VOICES = [
		{ id: 'mimo_default', label: 'MiMo Default (zh/en)', locales: ['zh', 'en'] },
		{ id: '冰糖', label: '冰糖 (中文·女)', locales: ['zh'] },
		{ id: '茉莉', label: '茉莉 (中文·女)', locales: ['zh'] },
		{ id: '苏打', label: '苏打 (中文·男)', locales: ['zh'] },
		{ id: '白桦', label: '白桦 (中文·男)', locales: ['zh'] },
		{ id: 'Mia', label: 'Mia (EN·F)', locales: ['en'] },
		{ id: 'Chloe', label: 'Chloe (EN·F)', locales: ['en'] },
		{ id: 'Milo', label: 'Milo (EN·M)', locales: ['en'] },
		{ id: 'Dean', label: 'Dean (EN·M)', locales: ['en'] }
	];

	// Cloudflare Workers AI text-to-speech: the models whose REST payload is known, and the
	// speakers each documents. A voice id carries its model: "model|speaker". MeloTTS answers
	// JSON around base64 WAV; the Aura models answer raw mp3 bytes. The free allowance is
	// 10,000 Neurons a day, reset daily.
	const CLOUDFLARE_VOICES = [
		{ id: '@cf/deepgram/aura-2-en|amalthea', label: 'Aura-2 Amalthea (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|andromeda', label: 'Aura-2 Andromeda (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|apollo', label: 'Aura-2 Apollo (male)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|arcas', label: 'Aura-2 Arcas (male)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|aries', label: 'Aura-2 Aries (male)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|asteria', label: 'Aura-2 Asteria (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|athena', label: 'Aura-2 Athena (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|atlas', label: 'Aura-2 Atlas (male)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|aurora', label: 'Aura-2 Aurora (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|callista', label: 'Aura-2 Callista (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|cora', label: 'Aura-2 Cora (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|cordelia', label: 'Aura-2 Cordelia (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|delia', label: 'Aura-2 Delia (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|draco', label: 'Aura-2 Draco (male)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|electra', label: 'Aura-2 Electra (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|harmonia', label: 'Aura-2 Harmonia (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|helena', label: 'Aura-2 Helena (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|hera', label: 'Aura-2 Hera (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|hermes', label: 'Aura-2 Hermes (male)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|hyperion', label: 'Aura-2 Hyperion (male)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|iris', label: 'Aura-2 Iris (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|janus', label: 'Aura-2 Janus (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|juno', label: 'Aura-2 Juno (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|jupiter', label: 'Aura-2 Jupiter (male)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|luna', label: 'Aura-2 Luna (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|mars', label: 'Aura-2 Mars (male)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|minerva', label: 'Aura-2 Minerva (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|neptune', label: 'Aura-2 Neptune (male)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|odysseus', label: 'Aura-2 Odysseus (male)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|ophelia', label: 'Aura-2 Ophelia (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|orion', label: 'Aura-2 Orion (male)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|orpheus', label: 'Aura-2 Orpheus (male)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|pandora', label: 'Aura-2 Pandora (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|phoebe', label: 'Aura-2 Phoebe (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|pluto', label: 'Aura-2 Pluto (male)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|saturn', label: 'Aura-2 Saturn (male)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|thalia', label: 'Aura-2 Thalia (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|theia', label: 'Aura-2 Theia (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|vesta', label: 'Aura-2 Vesta (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-en|zeus', label: 'Aura-2 Zeus (male)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-2-es|sirio', label: 'Aura-2 Sirio (male)', locales: ['es'] },
		{ id: '@cf/deepgram/aura-2-es|nestor', label: 'Aura-2 Nestor (male)', locales: ['es'] },
		{ id: '@cf/deepgram/aura-2-es|carina', label: 'Aura-2 Carina (female)', locales: ['es'] },
		{ id: '@cf/deepgram/aura-2-es|celeste', label: 'Aura-2 Celeste (female)', locales: ['es'] },
		{ id: '@cf/deepgram/aura-2-es|alvaro', label: 'Aura-2 Alvaro (male)', locales: ['es'] },
		{ id: '@cf/deepgram/aura-2-es|diana', label: 'Aura-2 Diana (female)', locales: ['es'] },
		{ id: '@cf/deepgram/aura-2-es|aquila', label: 'Aura-2 Aquila (male)', locales: ['es'] },
		{ id: '@cf/deepgram/aura-2-es|selena', label: 'Aura-2 Selena (female)', locales: ['es'] },
		{ id: '@cf/deepgram/aura-2-es|estrella', label: 'Aura-2 Estrella (female)', locales: ['es'] },
		{ id: '@cf/deepgram/aura-2-es|javier', label: 'Aura-2 Javier (male)', locales: ['es'] },
		{ id: '@cf/deepgram/aura-1|angus', label: 'Aura-1 Angus (male)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-1|asteria', label: 'Aura-1 Asteria (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-1|arcas', label: 'Aura-1 Arcas (male)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-1|orion', label: 'Aura-1 Orion (male)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-1|orpheus', label: 'Aura-1 Orpheus (male)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-1|athena', label: 'Aura-1 Athena (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-1|luna', label: 'Aura-1 Luna (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-1|zeus', label: 'Aura-1 Zeus (male)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-1|perseus', label: 'Aura-1 Perseus (male)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-1|helios', label: 'Aura-1 Helios (male)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-1|hera', label: 'Aura-1 Hera (female)', locales: ['en'] },
		{ id: '@cf/deepgram/aura-1|stella', label: 'Aura-1 Stella (female)', locales: ['en'] },
	];

	const SAMPLE_TEXT = {
		de: 'Dies ist eine Beispielstimme für das Vorlesen von Texten.',
		en: 'This is a sample of how this voice reads your documents.',
		fr: 'Voici un exemple de cette voix lisant vos documents.',
		es: 'Esta es una muestra de cómo esta voz lee tus documentos.',
		it: 'Questo è un esempio di come questa voce legge i tuoi documenti.',
		nl: 'Dit is een voorbeeld van hoe deze stem je documenten voorleest.',
		pt: 'Esta é uma amostra de como esta voz lê os seus documentos.'
	};

	let _origVoices = null;
	let _origAudio = null;
	let _prefObservers = [];

	// The reader can only render 'An unknown error occurred', so the real detail is kept here
	// for the preferences pane to show.
	this.lastError = null;

	/**
	 * Turn a failed request into something worth reading. Providers explain rejections in the
	 * response body, which is a Blob when responseType is 'blob' — where responseText throws.
	 */
	this.describeError = async function (e) {
		if (e && e.status) {
			let body = '';
			try {
				let response = e.xmlhttp?.response;
				if (response && typeof response.text === 'function') {
					body = await response.text();
				}
				else if (typeof response === 'string') {
					body = response;
				}
				else if (response && typeof response === 'object') {
					body = JSON.stringify(response);
				}
			}
			catch (ignore) {}
			return `HTTP ${e.status}${body ? ' — ' + body.slice(0, 2000) : ''}`;
		}
		return (e && e.message) || String(e);
	};

	this.rootURI = null;

	/* ------------------------------------------------------------------ prefs */

	/**
	 * A document may disagree with the global default for the handful of settings that describe
	 * how it should be read; everything else resolves globally as before.
	 */
	this.getPref = function (key) {
		let scoped = this.DocPrefs?.resolve(key);
		if (scoped !== undefined) return scoped;
		return Zotero.Prefs.get(PREF + key, true);
	};

	this.setPref = function (key, value) {
		return Zotero.Prefs.set(PREF + key, value, true);
	};

	/* ------------------------------------------------------------ profiles */

	/**
	 * Provider profiles: several connections side by side, each with its own enable switch and
	 * voice list. While the list is non-empty it is the only source of voices; the legacy global
	 * fields stay untouched as the fallback for installs that never created a profile.
	 */
	this.getProfiles = function () {
		let raw = this.getPref('profiles');
		if (!raw) return [];
		let parsed = raw;
		if (typeof parsed === 'string') {
			try {
				parsed = JSON.parse(parsed);
			}
			catch (e) {
				Zotero.logError(new Error('BYOK TTS: profiles are not valid JSON: ' + e.message));
				return [];
			}
		}
		if (!Array.isArray(parsed)) return [];
		// kept as-is: a profile carries connection fields and a voice list, not a voice's shape
		return parsed.filter(p => p && typeof p.id === 'string' && p.id.length);
	};

	this.saveProfiles = function (profiles) {
		this.setPref('profiles', JSON.stringify(profiles, null, 2));
	};

	this.getProfile = function (id) {
		return this.getProfiles().find(p => p.id === id) || null;
	};

	this._customDefaults = {
		method: 'POST',
		url: '',
		headers: '{"Content-Type":"application/json"}',
		body: '{"text":"{{text}}","voice":"{{voice}}"}',
		audioPath: '',
		mimeType: 'audio/mpeg',
		pcmSampleRate: '0'
	};

	/** Legacy global custom-endpoint fields, used when no profile owns the custom connection. */
	this._globalCustom = function () {
		let d = this._customDefaults;
		return {
			method: this.getPref('custom.method') || d.method,
			url: this.getPref('custom.url') || d.url,
			headers: this.getPref('custom.headers') || d.headers,
			body: this.getPref('custom.body') || d.body,
			audioPath: this.getPref('custom.audioPath') || d.audioPath,
			mimeType: this.getPref('custom.mimeType') || d.mimeType,
			pcmSampleRate: this.getPref('custom.pcmSampleRate') || d.pcmSampleRate
		};
	};

	/** Connection settings for a voice: the profile's own fields when it carries one, else globals. */
	this.cfgFor = function (voice) {
		// A profile owns its connection outright. An empty field means "the provider's default"
		// (the synthesizers fall back to their own endpoints), never a global value: a global
		// key or endpoint belongs to whichever provider the globals describe, and sending it to
		// another provider's host would leak that key.
		let scoped = !!(voice && voice.profile);
		let profile = scoped ? this.getProfile(voice.profile) : null;
		let pick = (key) => {
			if (scoped) return profile && profile[key] != null ? profile[key] : '';
			return this.getPref(key);
		};
		let globalCustom = this._globalCustom();
		let custom = !scoped
			? globalCustom
			: (profile && profile.custom && typeof profile.custom === 'object'
				? Object.assign({}, this._customDefaults, profile.custom)
				: globalCustom);
		return {
			provider: pick('provider'),
			baseUrl: pick('baseUrl'),
			apiKey: pick('apiKey'),
			model: pick('model'),
			cfAccountId: pick('cfAccountId'),
			// Older profiles predate these fields; fall back to the legacy values for them,
			// while every new profile carries its own copy.
			format: scoped
				? (profile && profile.format != null ? profile.format : this.getPref('format'))
				: this.getPref('format'),
			pcmSampleRate: scoped
				? (profile && profile.pcmSampleRate != null ? profile.pcmSampleRate : this.getPref('pcmSampleRate'))
				: this.getPref('pcmSampleRate'),
			custom
		};
	};

	/**
	 * First run of the profiles UI: lift whatever the global form holds into profile #1 so
	 * nothing configured is lost. The globals stay as the fallback.
	 */
	this.migrateToProfiles = function (name) {
		let profiles = this.getProfiles();
		if (profiles.length) return profiles;
		profiles = [{
			id: 'p' + Date.now().toString(36),
			name: name || this.getPref('provider') || 'Default',
			enabled: true,
			provider: this.getPref('provider'),
			baseUrl: this.getPref('baseUrl'),
			apiKey: this.getPref('apiKey'),
			model: this.getPref('model'),
			cfAccountId: this.getPref('cfAccountId'),
			format: this.getPref('format') || 'mp3',
			pcmSampleRate: this.getPref('pcmSampleRate') || '24000',
			custom: this._globalCustom(),
			voices: this._parseVoices(this.getPref('voices'))
		}];
		this.saveProfiles(profiles);
		return profiles;
	};

	/**
	 * Which of the three reading modes is in force for the document being read. They are
	 * mutually exclusive by construction rather than by three toggles agreeing to be exclusive:
	 * one value decides, so there is no state in which two are half-on.
	 */
	this.MODES = ['narrator', 'podcast', 'audiobook'];

	this.mode = function () {
		let mode = this.getPref('mode');
		return this.MODES.includes(mode) ? mode : 'podcast';
	};

	/**
	 * Which update channel this install follows, read from the packaged manifest rather than a
	 * preference: Zotero takes update_url from there at install time and nothing at runtime can
	 * redirect it, so a preference claiming otherwise would simply be wrong.
	 *
	 * @return {Promise<{channel: String, url: String|null}>}
	 */
	this.updateChannel = async function () {
		try {
			let response = await fetch(this.rootURI + 'manifest.json');
			let manifest = await response.json();
			let url = manifest?.applications?.zotero?.update_url || null;
			return { channel: /update-dev\.json$/.test(url || '') ? 'dev' : 'stable', url };
		}
		catch (e) {
			Zotero.debug('BYOK TTS: could not read the update channel — ' + (e.message || e));
			return { channel: 'stable', url: null };
		}
	};

	this.isEnabled = function () {
		return !!this.getPref('enabled') && this.getVoices().length > 0;
	};

	/**
	 * @return {Array<{id: String, label: String, locales: String[]}>}
	 */
	this._parseVoices = function (raw) {
		if (!raw) return [];
		let parsed = raw;
		if (typeof parsed === 'string') {
			try {
				parsed = JSON.parse(parsed);
			}
			catch (e) {
				Zotero.logError(new Error('BYOK TTS: voice list is not valid JSON: ' + e.message));
				return [];
			}
		}
		if (!Array.isArray(parsed)) return [];
		return parsed
			.filter(v => v && typeof v.id === 'string' && v.id.length)
			.map(v => ({
				id: v.id,
				label: v.label || v.id,
				locales: Array.isArray(v.locales) && v.locales.length ? v.locales : ['en-US']
			}));
	};

	/**
	 * Voices of every enabled profile while any profile exists, else the legacy global list.
	 * Profile voices carry `profile` so synthesis can resolve their connection.
	 */
	this.getVoices = function () {
		let all = this.getProfiles();
		// Decided by the existence of profiles, not by how many are enabled: switching every
		// profile off must yield no voices, not resurrect the legacy global list
		if (all.length) {
			let out = [];
			for (let p of all.filter(p => p.enabled !== false)) {
				for (let v of this._parseVoices(p.voices)) {
					out.push(Object.assign({ profile: p.id }, v));
				}
			}
			return out;
		}
		// Once the legacy form has been migrated, deleting every profile must leave no voices
		// rather than quietly resurrect the old global list.
		if (this.getPref('profilesMigrated')) return [];
		return this._parseVoices(this.getPref('voices'));
	};

	this.voiceCatalogID = function (voice) {
		return PREFIX + (voice.profile ? voice.profile + ':' : '') + voice.id;
	};

	this.getVoiceByID = function (id) {
		let bare = id.startsWith(PREFIX) ? id.slice(PREFIX.length) : id;
		let profile = null;
		let colon = bare.indexOf(':');
		if (colon > 0) {
			profile = bare.slice(0, colon);
			bare = bare.slice(colon + 1);
		}
		return this.getVoices().find(v => v.id === bare && (v.profile || null) === profile) || null;
	};

	/* ------------------------------------------------------- voice catalog */

	/**
	 * Build a voices response in the shape the reader's parseVoicesResponse() expects:
	 * { <tier>: [ { creditsPerMinute, segmentGranularity, voices: {id: {label}}, locales: {...} } ] }
	 * creditsPerMinute of 0 makes the reader treat these voices as unmetered, so no quota UI.
	 */
	this.buildCatalog = function () {
		let voices = this.getVoices();
		if (!voices.length) return null;

		let tier = this.getPref('tier') || 'premium';
		if (!['standard', 'premium', 'local'].includes(tier)) tier = 'premium';
		let granularity = this.getPref('granularity') === 'paragraph' ? 'paragraph' : 'sentence';

		// One config per profile so Zotero's voice menu can draw a divider between providers.
		// buildVoiceOptions sorts by creditsPerMinute and inserts a divider whenever the value
		// changes between adjacent voices. All three values are falsy (so minutesRemaining is
		// null and no credits UI appears), coerce to 0 in its subtraction sort (preserving
		// profile order), and are strictly different from each other. Cycling three values keeps
		// every adjacent pair distinct however many profiles are enabled.
		let separators = [0, false, ''];
		let groups = new Map();
		for (let voice of voices) {
			let key = voice.profile || '';
			if (!groups.has(key)) groups.set(key, []);
			groups.get(key).push(voice);
		}

		let configs = [];
		let groupIndex = 0;
		for (let group of groups.values()) {
			let voiceMap = {};
			let locales = {};
			for (let voice of group) {
				let id = this.voiceCatalogID(voice);
				voiceMap[id] = { label: voice.label };
				for (let locale of voice.locales) {
					if (!locales[locale]) locales[locale] = { default: [], other: [] };
					if (!locales[locale].default.includes(id)) locales[locale].default.push(id);
				}
			}
			configs.push({
				creditsPerMinute: separators[groupIndex % separators.length],
				segmentGranularity: granularity,
				sentenceDelay: 0,
				voices: voiceMap,
				locales
			});
			groupIndex++;
		}

		return { [tier]: configs };
	};

	/**
	 * If the user has ever opened "More Voices…", Zotero persists an explicit allowlist per
	 * language and tier, and anything missing from it is hidden. Make sure our voices are in it.
	 */
	this.reconcileEnabledVoices = async function () {
		let existing;
		try {
			existing = await IOUtils.readJSON(ENABLED_VOICES_PATH);
		}
		catch (e) {
			return; // No allowlist yet — voices default to visible
		}
		if (!existing || typeof existing !== 'object') return;

		let tier = this.getPref('tier') || 'premium';
		let ids = this.getVoices().map(v => this.voiceCatalogID(v));
		let modified = false;

		for (let langConfig of Object.values(existing)) {
			if (!langConfig || !Array.isArray(langConfig[tier])) continue;
			for (let id of ids) {
				if (!langConfig[tier].includes(id)) {
					langConfig[tier].push(id);
					modified = true;
				}
			}
		}
		if (modified) {
			await IOUtils.writeJSON(ENABLED_VOICES_PATH, existing);
			Zotero.debug('BYOK TTS: added voices to the persisted Read Aloud allowlist');
		}
	};

	/* ------------------------------------------------------------ synthesis */

	this.sampleTextFor = function (locale) {
		let base = String(locale || 'en').split('-')[0].toLowerCase();
		return SAMPLE_TEXT[base] || SAMPLE_TEXT.en;
	};

	/**
	 * @param {Object|String} segment - A reader segment, or the string 'sample'
	 * @param {String} voiceID - Namespaced voice ID (byok:<id>)
	 * @return {Promise<{audio: Blob|null, error: String|undefined}>}
	 */
	this.getAudio = async function (segment, voiceID) {
		let voice = this.getVoiceByID(voiceID);
		if (!voice) {
			return { audio: null, error: 'unknown' };
		}
		let locale = voice.locales[0];
		let text;
		if (segment === 'sample') {
			text = this.sampleTextFor(locale);
		}
		else {
			// Measure the document before judging the first segment, otherwise the layout rules
			// stay dormant for whatever plays before the reader panel is ever opened
			if (this.Skip && this.Skip.anyOn() && !this.Skip.stats) {
				await this.Skip.ensureStats();
			}
			// Casting numbers the whole document up front, so the voice a paragraph is read
			// in does not depend on the route the reader took to reach it
			if (this.Cast?.enabled()) {
				await this.Cast.ensureIndex();
			}
			let result = this.Skip
				? this.Skip.apply(segment, 'playback')
				: { text: String(segment?.text ?? '') };
			if (result.skipped) {
				// Answer locally: the reader advances, nothing is sent, nothing is billed
				Zotero.debug(`BYOK TTS: skipped a segment (${result.reason})`);
				return { audio: this._silence() };
			}
			text = result.text;
		}
		if (!text.trim()) {
			return { audio: null, error: 'unknown' };
		}

		// A leading [Name] hands the line to that character's voice
		let speaker = this.matchSpeaker(text, segment);
		if (speaker) {
			voice = speaker.voice;
			locale = voice.locales[0];
			text = speaker.text;
		}

		let started = Date.now();
		let cfg = this.cfgFor(voice);
		try {
			let blob = await this.synthesize(text, voice, locale, cfg);
			if (!blob || !blob.size) throw new Error('Provider returned empty audio');
			this.Log?.write('request', {
				provider: cfg.provider,
				model: cfg.model,
				voice: voice.id,
				chars: text.length,
				ms: Date.now() - started,
				bytes: blob.size,
				type: blob.type,
				sample: segment === 'sample',
				sent: this.Log.clip(text)
			});
			return { audio: blob };
		}
		catch (e) {
			Zotero.logError(e);
			this.lastError = `[${new Date().toLocaleTimeString()}] voice "${voice.id}", `
				+ `model "${cfg.model}"\n${await this.describeError(e)}`;
			this.Log?.write('request', {
				provider: cfg.provider,
				model: cfg.model,
				voice: voice.id,
				chars: text.length,
				ms: Date.now() - started,
				status: e?.status ?? null,
				error: await this.describeError(e),
				sent: this.Log.clip(text)
			});
			// Only 'network' and 'unknown' are safe to report: 'quota-exceeded' and
			// 'daily-limit-exceeded' make the reader offer to top up Zotero credits.
			let error = (e instanceof Zotero.HTTP.BrowserOfflineException) ? 'network' : 'unknown';
			return { audio: null, error };
		}
	};

	/**
	 * Gemini and most expressive models take direction as natural language in the text itself
	 * ("Say cheerfully: …"), so in prepend mode the style prompt is glued to the front of every
	 * segment. Applied here rather than in getAudio() so the pane's test button hears it too.
	 */
	this._applyStyle = function (text) {
		let prompt = (this.getPref('stylePrompt') || '').trim();
		if (!prompt || this.getPref('styleMode') !== 'prepend') return text;
		// A trailing colon or dash reads as running into the sentence; anything else is a
		// standalone instruction and wants a break after it.
		let separator = /[:\-–—]$/.test(prompt) ? ' ' : '\n\n';
		return prompt + separator + text;
	};

	/** Merge the user's extra JSON over a request body, for provider-specific knobs. */
	this._withExtraBody = function (body) {
		let raw = (this.getPref('extraBody') || '').trim();
		if (!raw) return body;
		let extra;
		try {
			extra = JSON.parse(raw);
		}
		catch (e) {
			throw new Error('Extra request JSON is not valid JSON: ' + e.message);
		}
		return Object.assign({}, body, extra);
	};

	/**
	 * Inline performance tags that have been tried and behave, grouped by register. Defined here
	 * rather than in the pane because the skip rules also need them: "Text in [ ]" would
	 * otherwise strip every tag out before synthesis, which is exactly how a document's
	 * [whispering] silently stops working.
	 */
	this.EMOTIONS = [
		['byok-emotion-group-amusement', ['laughing', 'silly', 'hysterical']],
		['byok-emotion-group-joy', ['joyful', 'delighted', 'thrilled', 'ecstatic']],
		['byok-emotion-group-yearning', ['longing', 'lust']],
		['byok-emotion-group-surprise', ['surprised', 'startled', 'flabbergasted']],
		['byok-emotion-group-displeasure', ['annoyed', 'bitter', 'angry', 'hostile', 'disgusted']],
		['byok-emotion-group-delivery', ['whispering']]
	];

	this.emotionTags = function () {
		return this.EMOTIONS.flatMap(([, tags]) => tags);
	};

	/* --------------------------------------------------------------- speakers */

	/** @return {Array<{tag: String, voice: String}>} */
	this.getSpeakers = function () {
		let raw = this.getPref('speakers');
		if (!raw) return [];
		try {
			let parsed = JSON.parse(raw);
			return Array.isArray(parsed)
				? parsed.filter(s => s && s.tag && s.voice)
				: [];
		}
		catch (e) {
			Zotero.logError(new Error('BYOK TTS: speaker list is not valid JSON: ' + e.message));
			return [];
		}
	};

	this.speakerTags = function () {
		return this.getSpeakers().map(s => String(s.tag).toLowerCase());
	};

	/**
	 * Give each character its own voice. A leading [Name] naming a configured speaker switches
	 * the voice for that segment and is removed before the text is sent.
	 *
	 * @return {{voice: Object, text: String}|null}
	 */
	this.matchSpeaker = function (text, segment) {
		let speakers = this.getSpeakers();
		let voices = this.getVoices();
		let match = /^\s*\[([^\]]+)\]\s*/.exec(text);

		let mode = this.mode();

		// A tagged line is only a character's line in audiobook mode; in the others the tag is
		// document furniture and the skip rules deal with it
		if (mode === 'audiobook' && match && speakers.length) {
			let name = match[1].trim().toLowerCase();
			let speaker = speakers.find(s => String(s.tag).toLowerCase() === name);
			if (speaker) {
				let voice = voices.find(v => v.id === speaker.voice);
				if (voice) return { voice, text: text.slice(match[0].length) };
			}
		}

		// Nothing claimed this line. A document that carries no tags at all can still be given
		// more than one voice by rotating them over its structure, which is what most documents
		// need — a standard cannot be tagged for a cast that was never written into it.
		if (mode === 'podcast') {
			let cast = this.Cast?.voiceFor(segment);
			if (cast) return { voice: cast, text };
		}

		// Everything not claimed by a speaker — narration, headings — can have a voice of its
		// own, so a story reads as a narrator plus its characters rather than one voice doing
		// all of it.
		let fallback = mode === 'audiobook' ? this.getPref('speakers.default') : '';
		if (fallback) {
			let voice = voices.find(v => v.id === fallback);
			if (voice) return { voice, text };
		}
		return null;
	};

	/** OpenRouter is offered separately for convenience but speaks the OpenAI dialect. */
	this.providerKind = function () {
		let provider = this.getPref('provider');
		return provider === 'openrouter' ? 'openai' : provider;
	};

	this.synthesize = async function (text, voice, locale, cfg) {
		cfg = cfg || this.cfgFor(voice);
		text = this._applyStyle(text);
		let kind = cfg.provider === 'openrouter' ? 'openai' : cfg.provider;
		switch (kind) {
			case 'elevenlabs':
				return this._elevenLabs(text, voice, cfg);
			case 'speechify':
				return this._speechify(text, voice, locale, cfg);
			case 'azure':
				return this._azure(text, voice, locale, cfg);
			case 'google':
				return this._google(text, voice, cfg);
			case 'xiaomi':
				return this._xiaomi(text, voice, cfg);
			case 'cloudflare':
				return this._cloudflare(text, voice, cfg);
			case 'custom':
				return this._custom(text, voice, locale, cfg);
			case 'openai':
			default:
				return this._openAI(text, voice, cfg);
		}
	};

	// OpenAI-compatible: OpenAI, Groq, DeepInfra, Kokoro-FastAPI, Speaches,
	// openedai-speech, LM Studio, and most self-hosted servers.
	this._openAI = async function (text, voice, cfg) {
		let base = (cfg.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
		let format = cfg.format || 'mp3';
		// Speed is applied by the reader during playback, so always request 1x.
		let body = {
			model: cfg.model || 'gpt-4o-mini-tts',
			input: text,
			voice: voice.id,
			response_format: format
		};
		// OpenAI's expressive models take direction here instead of inline
		let stylePrompt = (this.getPref('stylePrompt') || '').trim();
		if (stylePrompt && this.getPref('styleMode') === 'instructions') {
			body.instructions = stylePrompt;
		}
		body = this._withExtraBody(body);

		let headers = { 'Content-Type': 'application/json' };
		let key = cfg.apiKey;
		if (key) headers.Authorization = 'Bearer ' + key;

		let audio = await this._requestBlob('POST', base + '/audio/speech', headers, JSON.stringify(body));

		// Some models emit only headerless PCM — Gemini via OpenRouter rejects every other
		// format outright. The reader can't decode that, so give it a WAV container.
		if (format === 'pcm') {
			let rate = parseInt(cfg.pcmSampleRate, 10) || 24000;
			return this._pcmToWavBlob(audio, rate);
		}
		return audio;
	};

	this._elevenLabs = async function (text, voice, cfg) {
		let base = (cfg.baseUrl || 'https://api.elevenlabs.io/v1').replace(/\/+$/, '');
		let url = base + '/text-to-speech/' + encodeURIComponent(voice.id) + '?output_format=mp3_44100_128';
		let headers = {
			'Content-Type': 'application/json',
			'xi-api-key': cfg.apiKey || ''
		};
		let body = JSON.stringify(this._withExtraBody({
			text,
			model_id: cfg.model || 'eleven_turbo_v2_5'
		}));
		return this._requestBlob('POST', url, headers, body);
	};

	// Speechify returns base64 audio inside JSON on /audio/speech. Its /audio/stream sibling
	// hands back raw bytes, but only documents the output_format enum, so this takes the
	// endpoint whose plain audio_format values are pinned down.
	this._speechify = async function (text, voice, locale, cfg) {
		let base = (cfg.baseUrl || 'https://api.speechify.ai/v1').replace(/\/+$/, '');
		let headers = {
			'Content-Type': 'application/json',
			Authorization: 'Bearer ' + (cfg.apiKey || '')
		};
		let body = {
			input: text,
			voice_id: voice.id,
			audio_format: 'mp3'
		};
		let model = cfg.model;
		if (model) body.model = model;
		if (locale) body.language = locale;

		let xhr = await this._request(
			'POST', base + '/audio/speech', headers, JSON.stringify(this._withExtraBody(body)), 'json'
		);
		let data = xhr.response?.audio_data;
		if (!data) throw new Error('Speechify response contained no audio_data');
		return this._blob([this._base64ToBytes(data)], 'audio/mpeg');
	};

	this._azure = async function (text, voice, locale, cfg) {
		let base = (cfg.baseUrl || '').trim().replace(/\/+$/, '');
		let url = /^https?:\/\//i.test(base)
			? base
			: `https://${base || 'westeurope'}.tts.speech.microsoft.com/cognitiveservices/v1`;
		let headers = {
			'Content-Type': 'application/ssml+xml',
			'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
			'Ocp-Apim-Subscription-Key': cfg.apiKey || ''
		};
		let ssml = '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="'
			+ this._xml(locale) + '"><voice name="' + this._xml(voice.id) + '">'
			+ this._xml(text) + '</voice></speak>';
		return this._requestBlob('POST', url, headers, ssml);
	};

	// Gemini TTS returns base64 raw PCM (24 kHz, mono, 16-bit), which needs a WAV header
	// before AudioContext.decodeAudioData() will touch it.
	this._google = async function (text, voice, cfg) {
		let base = (cfg.baseUrl || 'https://generativelanguage.googleapis.com/v1beta')
			.replace(/\/+$/, '');
		let model = cfg.model || 'gemini-2.5-flash-preview-tts';
		let url = base + '/models/' + encodeURIComponent(model) + ':generateContent';
		let headers = {
			'Content-Type': 'application/json',
			'x-goog-api-key': cfg.apiKey || ''
		};
		let body = JSON.stringify({
			contents: [{ parts: [{ text }] }],
			generationConfig: {
				responseModalities: ['AUDIO'],
				speechConfig: {
					voiceConfig: { prebuiltVoiceConfig: { voiceName: voice.id } }
				}
			}
		});
		let xhr = await this._request('POST', url, headers, body, 'json');
		let data = this._dig(xhr.response, 'candidates.0.content.parts.0.inlineData.data');
		if (!data) throw new Error('Gemini response contained no audio');
		return this._pcmToWavBlob(this._base64ToBytes(data), 24000);
	};

	// Xiaomi MiMo TTS has no /audio/speech route (404 at the gateway): the text goes as an
	// assistant message, and the mp3 comes back as base64 in choices[0].message.audio.data —
	// the shape OpenAI gave its audio chat models.
	this._xiaomi = async function (text, voice, cfg) {
		let base = (cfg.baseUrl || 'https://api.xiaomimimo.com/v1').replace(/\/+$/, '');
		let headers = {
			'Content-Type': 'application/json',
			Authorization: 'Bearer ' + (cfg.apiKey || '')
		};
		let body = this._withExtraBody({
			model: cfg.model || 'mimo-v2.5-tts',
			messages: [{ role: 'assistant', content: text }],
			audio: { format: 'mp3', voice: voice.id }
		});
		let xhr = await this._request('POST', base + '/chat/completions', headers, JSON.stringify(body), 'json');
		let data = this._dig(xhr.response, 'choices.0.message.audio.data');
		if (!data) throw new Error('Xiaomi MiMo response contained no audio — is the Model a speech model?');
		return this._blob([this._base64ToBytes(data)], 'audio/mpeg');
	};

	// Cloudflare Workers AI: POST /accounts/{account}/ai/run/{model}. Aura takes {text,
	// speaker} and answers raw audio/mpeg bytes; MeloTTS takes {prompt, lang} and answers JSON
	// with the audio as base64 WAV. Cloudflare answers 5xx intermittently, so a server error
	// is retried once after a pause; a 4xx would answer the same again.
	this._wait = function (ms) {
		return new Promise(resolve => {
			if (typeof setTimeout === 'function') setTimeout(resolve, ms);
			else Zotero.Utilities.setTimeout(resolve, ms);
		});
	};

	this._cloudflare = async function (text, voice, cfg) {
		let id = String(voice.id);
		let sep = id.indexOf('|');
		if (sep < 0) throw new Error('Not a Cloudflare voice id: ' + id);
		let model = id.slice(0, sep);
		let speaker = id.slice(sep + 1);
		let account = (cfg.cfAccountId || '').trim();
		if (!account) throw new Error('Cloudflare account ID is not configured');
		let url = 'https://api.cloudflare.com/client/v4/accounts/'
			+ encodeURIComponent(account) + '/ai/run/' + model;
		let headers = {
			'Content-Type': 'application/json',
			Authorization: 'Bearer ' + (cfg.apiKey || '')
		};
		let melotts = model === '@cf/myshell-ai/melotts';
		let body = JSON.stringify(melotts ? { prompt: text, lang: speaker } : { text, speaker });
		let xhr;
		try {
			xhr = await this._request('POST', url, headers, body, melotts ? 'json' : 'blob');
		}
		catch (e) {
			if (!e || !(e.status >= 500)) throw e;
			await this._wait(500);
			xhr = await this._request('POST', url, headers, body, melotts ? 'json' : 'blob');
		}
		if (melotts) {
			let data = this._dig(xhr.response, 'result.audio');
			if (!data) throw new Error('Cloudflare MeloTTS response contained no audio');
			return this._blob([this._base64ToBytes(data)], 'audio/wav');
		}
		if (!xhr.response || !xhr.response.size) throw new Error('Cloudflare response contained no audio');
		return xhr.response;
	};

	this._custom = async function (text, voice, locale, cfg) {
		let c = cfg.custom || this._globalCustom();
		let url = String(c.url || '').trim();
		if (!url) throw new Error('No custom endpoint URL configured');
		let method = String(c.method || 'POST').toUpperCase();

		let headers;
		try {
			headers = JSON.parse(c.headers || '{}');
		}
		catch (e) {
			throw new Error('Custom headers are not valid JSON: ' + e.message);
		}
		headers = this._fillObject(headers, text, voice, locale, cfg);
		url = this._fill(url, text, voice, locale, true, cfg);

		let body = null;
		if (method !== 'GET' && method !== 'HEAD') {
			body = this._fill(String(c.body || ''), text, voice, locale, false, cfg);
		}

		let audioPath = String(c.audioPath || '').trim();
		if (!audioPath) {
			return this._requestBlob(method, url, headers, body);
		}

		// Base64 audio nested in a JSON response
		let xhr = await this._request(method, url, headers, body, 'json');
		let data = this._dig(xhr.response, audioPath);
		if (!data) throw new Error('No audio found at response path "' + audioPath + '"');
		let bytes = this._base64ToBytes(data);
		let sampleRate = parseInt(c.pcmSampleRate, 10) || 0;
		return sampleRate
			? this._pcmToWavBlob(bytes, sampleRate)
			: this._blob([bytes], c.mimeType || 'audio/mpeg');
	};

	/* ------------------------------------------------------------- HTTP glue */

	this._request = async function (method, url, headers, body, responseType) {
		return Zotero.HTTP.request(method, url, {
			headers,
			body: body ?? undefined,
			responseType,
			timeout: 60000,
			successCodes: [200, 201],
			errorDelayMax: 0
		});
	};

	this._requestBlob = async function (method, url, headers, body) {
		let xhr = await this._request(method, url, headers, body, 'blob');
		return xhr.response;
	};

	/* ---------------------------------------------------------------- helpers */

	// Build in this sandbox, where the byte arrays were created — constructing across
	// compartments risks tripping over Xray wrappers. The resulting Blob is a normal DOM
	// object, so Zotero's Cu.cloneInto() into the reader window handles it fine.
	this._blob = function (parts, type) {
		let Ctor = (typeof Blob !== 'undefined' && Blob) || Zotero.getMainWindow()?.Blob;
		return new Ctor(parts, { type });
	};

	/** A beat of silence for skipped segments, so playback moves on without a request. */
	this._silence = function (seconds = 0.06, sampleRate = 24000) {
		return this._pcmToWavBlob(new Uint8Array(Math.round(seconds * sampleRate) * 2), sampleRate);
	};

	this._base64ToBytes = function (b64) {
		let binary = atob(String(b64).replace(/\s+/g, ''));
		let bytes = new Uint8Array(binary.length);
		for (let i = 0; i < binary.length; i++) {
			bytes[i] = binary.charCodeAt(i);
		}
		return bytes;
	};

	/**
	 * Wrap headerless PCM in a WAV container so AudioContext.decodeAudioData() accepts it.
	 * `pcm` may be a Uint8Array or a Blob — Blob parts are passed straight through, which
	 * avoids reading a cross-compartment ArrayBuffer just to prepend 44 bytes.
	 */
	this._pcmToWavBlob = function (pcm, sampleRate, channels = 1, bitsPerSample = 16) {
		let dataLength = pcm.byteLength ?? pcm.size;
		let blockAlign = channels * bitsPerSample / 8;
		let byteRate = sampleRate * blockAlign;
		let header = new ArrayBuffer(44);
		let view = new DataView(header);
		let ascii = (offset, str) => {
			for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
		};
		ascii(0, 'RIFF');
		view.setUint32(4, 36 + dataLength, true);
		ascii(8, 'WAVE');
		ascii(12, 'fmt ');
		view.setUint32(16, 16, true);        // PCM chunk size
		view.setUint16(20, 1, true);         // format = PCM
		view.setUint16(22, channels, true);
		view.setUint32(24, sampleRate, true);
		view.setUint32(28, byteRate, true);
		view.setUint16(32, blockAlign, true);
		view.setUint16(34, bitsPerSample, true);
		ascii(36, 'data');
		view.setUint32(40, dataLength, true);
		return this._blob([new Uint8Array(header), pcm], 'audio/wav');
	};

	this._xml = function (str) {
		return String(str)
			.replace(/&/g, '&amp;')
			.replace(/</g, '&lt;')
			.replace(/>/g, '&gt;')
			.replace(/"/g, '&quot;')
			.replace(/'/g, '&apos;');
	};

	/**
	 * Substitute {{text}} / {{voice}} / {{model}} / {{lang}} / {{key}} in a template.
	 * `urlEncode` percent-encodes for URLs; otherwise values are JSON-string-escaped so a
	 * template like {"text":"{{text}}"} stays valid JSON for any input.
	 */
	this._fill = function (template, text, voice, locale, urlEncode, cfg) {
		cfg = cfg || this.cfgFor(voice);
		let esc = v => urlEncode
			? encodeURIComponent(v)
			: JSON.stringify(String(v)).slice(1, -1);
		return String(template)
			.replace(/\{\{text\}\}/g, esc(text))
			.replace(/\{\{voice\}\}/g, esc(voice.id))
			.replace(/\{\{model\}\}/g, esc(cfg.model || ''))
			.replace(/\{\{lang\}\}/g, esc(locale || ''))
			.replace(/\{\{key\}\}/g, esc(cfg.apiKey || ''));
	};

	this._fillObject = function (obj, text, voice, locale, cfg) {
		cfg = cfg || this.cfgFor(voice);
		let out = {};
		for (let [k, v] of Object.entries(obj)) {
			// Header values are raw strings, not JSON, so substitute without escaping
			out[k] = String(v)
				.replace(/\{\{text\}\}/g, String(text))
				.replace(/\{\{voice\}\}/g, voice.id)
				.replace(/\{\{model\}\}/g, cfg.model || '')
				.replace(/\{\{lang\}\}/g, locale || '')
				.replace(/\{\{key\}\}/g, cfg.apiKey || '');
		}
		return out;
	};

	this._dig = function (obj, path) {
		return String(path).split('.').reduce((acc, key) => (acc == null ? acc : acc[key]), obj);
	};

	/* ------------------------------------------------- voice list discovery */

	/**
	 * Ask the configured provider what voices it offers. Used by the "Load voices" button.
	 * @return {Promise<Array>} voice entries ready to be written to the voices pref
	 */
	this.fetchRemoteVoices = async function (cfg) {
		// The provider that answers must be the one whose connection we use: with a profile
		// passed in, its provider and fields decide everything; the globals only serve the
		// legacy no-profile path
		let g = (key) => (cfg ? (cfg[key] ?? '') : this.getPref(key));
		let rawProvider = cfg ? cfg.provider : this.getPref('provider');
		let provider = rawProvider === 'openrouter' ? 'openai' : rawProvider;
		let key = g('apiKey');
		let baseOf = (def) => String(g('baseUrl') || def).replace(/\/+$/, '');

		if (provider === 'elevenlabs') {
			let base = baseOf('https://api.elevenlabs.io/v1').replace(/\/+$/, '');
			let xhr = await this._request('GET', base + '/voices', { 'xi-api-key': key || '' }, null, 'json');
			return (xhr.response?.voices || []).map(v => ({
				id: v.voice_id,
				label: v.name,
				locales: this._elevenLabsLocales(v)
			}));
		}

		if (provider === 'speechify') {
			let base = baseOf('https://api.speechify.ai/v1').replace(/\/+$/, '');
			let headers = { Authorization: 'Bearer ' + (key || '') };
			let voices = [];
			let seen = new Set();
			let cursor = null;

			// Paged, and the page cap keeps a misread cursor from looping forever
			for (let page = 0; page < 10; page++) {
				let url = base + '/voices' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : '');
				let xhr = await this._request('GET', url, headers, null, 'json');
				let batch = xhr.response?.voices || (Array.isArray(xhr.response) ? xhr.response : []);
				let added = 0;
				for (let v of batch) {
					if (!v?.id || seen.has(v.id)) continue;
					seen.add(v.id);
					added++;
					voices.push({
						id: v.id,
						label: v.display_name || v.id,
						locales: this._speechifyLocales(v)
					});
				}
				let next = xhr.response?.next_cursor;
				if (!xhr.response?.has_more || !next || next === cursor || !added) break;
				cursor = next;
			}
			return voices;
		}

		if (provider === 'xiaomi') {
			// MiMo publishes no voice-list endpoint; offer its documented built-in voices.
			return XIAOMI_VOICES.map(v => ({ ...v }));
		}

		if (provider === 'cloudflare') {
			// The speakers are constants of each model; Cloudflare publishes no per-model list.
			return CLOUDFLARE_VOICES.map(v => ({ ...v }));
		}

		if (provider === 'openai') {
			let defaultBase = rawProvider === 'openrouter'
				? 'https://openrouter.ai/api/v1'
				: 'https://api.openai.com/v1';
			let base = baseOf(defaultBase);
			let headers = key ? { Authorization: 'Bearer ' + key } : {};

			// OpenRouter keeps speech models out of its default /models listing and publishes
			// each one's voice list under supported_voices.
			if (rawProvider === 'openrouter' || /(^|\/\/|\.)openrouter\.ai/.test(base)) {
				let xhr = await this._request(
					'GET', base + '/models?output_modalities=speech', headers, null, 'json'
				);
				let models = xhr.response?.data || [];
				let wanted = g('model');
				let match = models.find(m => m.id === wanted);
				if (!match) {
					throw new Error(
						`OpenRouter has no speech model "${wanted}". Available: `
						+ models.map(m => m.id).join(', ')
					);
				}
				let names = match.supported_voices || [];
				if (!names.length) {
					// Some providers take reference audio or a custom voice id instead of publishing a
					// catalogue, so there is genuinely nothing to list. Naming the models that do
					// saves working that out one model at a time.
					let withVoices = models
						.filter(m => (m.supported_voices || []).length)
						.map(m => `${m.id} (${m.supported_voices.length})`);
					let alternatives = withVoices.length
						? ' Models that do publish voices: ' + withVoices.join(', ')
						: '';
					throw new Error(
						`OpenRouter publishes no voice list for "${wanted}" — this model takes a voice `
						+ 'id or reference audio of your own, so enter one by hand.'
						+ alternatives
					);
				}
				return names.map(id => ({
					id,
					label: String(id).split(':')[0],
					locales: this._localesForVoiceName(id)
				}));
			}

			// Kokoro-FastAPI, Speaches, openedai-speech and friends expose this;
			// api.openai.com does not, so the caller falls back to the built-in list.
			let xhr = await this._request('GET', base + '/audio/voices', headers, null, 'json');
			let list = xhr.response?.voices || xhr.response?.data || [];
			return list.map((v) => {
				let id = typeof v === 'string' ? v : (v.id || v.name);
				return { id, label: typeof v === 'string' ? v : (v.name || id), locales: ['en'] };
			}).filter(v => v.id);
		}

		throw new Error('Voice discovery is not supported for this provider — enter voices manually.');
	};

	const MULTILINGUAL = ['en', 'de', 'fr', 'es', 'it', 'nl', 'pt'];

	// Most providers encode the language in the voice name. Read it out where we can, so voices
	// land under the right reader language; assume multilingual when nothing is encoded.
	this._localesForVoiceName = function (name) {
		let id = String(name);
		// de-DE-Klaus:MAI-Voice-2
		let m = /^([a-z]{2})-[A-Z]{2}\b/.exec(id);
		if (m) return [m[1]];
		// Kokoro: <language><gender>_name, e.g. af_bella (American), bm_george (British)
		m = /^([abefhijpz])[fm]_/.exec(id);
		if (m) {
			return [{ a: 'en', b: 'en', e: 'es', f: 'fr', h: 'hi', i: 'it', j: 'ja', p: 'pt', z: 'zh' }[m[1]]];
		}
		// Voxtral: en_paul_sad, gb_oliver_neutral, fr_marie_happy
		m = /^([a-z]{2})_/.exec(id);
		if (m) return [m[1] === 'gb' ? 'en' : m[1]];
		// Deepgram: aura-2-agathe-fr, flux-alexis-en
		m = /-([a-z]{2})$/.exec(id);
		if (m) return [m[1]];
		return MULTILINGUAL.slice();
	};

	// The reader matches a region-tagged voice only against documents in that exact region, but
	// an untagged one against every region — so language codes are left bare on purpose.
	/**
	 * Ask the provider what models it has, so the Model field can be picked from rather than
	 * typed. Providers that have no concept of a model, or no endpoint for it, simply return
	 * an empty list and the field stays free text.
	 *
	 * @return {Promise<Array<{id: String, label: String}>>}
	 */
	this.fetchRemoteModels = async function (cfg) {
		let g = (k) => (cfg ? (cfg[k] ?? '') : this.getPref(k));
		let provider = cfg ? cfg.provider : this.getPref('provider');
		let key = g('apiKey');
		let baseOf = (def) => String(g('baseUrl') || def).replace(/\/+$/, '');
		let bearer = key ? { Authorization: 'Bearer ' + key } : {};

		if (provider === 'openrouter' || /(^|\/\/|\.)openrouter\.ai/.test(baseOf(''))) {
			let base = baseOf('https://openrouter.ai/api/v1');
			// Speech models are absent from OpenRouter's default listing
			let xhr = await this._request(
				'GET', base + '/models?output_modalities=speech', bearer, null, 'json');
			return (xhr.response?.data || []).map(m => ({ id: m.id, label: m.name || m.id }));
		}

		if (provider === 'speechify') {
			let base = baseOf('https://api.speechify.ai/v1');
			let xhr = await this._request('GET', base + '/audio/models', bearer, null, 'json');
			let list = xhr.response?.models || [];
			return list
				.filter(m => !m.deprecated)
				.map(m => ({ id: m.id, label: m.name ? `${m.id} — ${m.name}` : m.id }));
		}

		if (provider === 'elevenlabs') {
			let base = baseOf('https://api.elevenlabs.io/v1');
			let xhr = await this._request(
				'GET', base + '/models', { 'xi-api-key': key || '' }, null, 'json');
			let list = Array.isArray(xhr.response) ? xhr.response : (xhr.response?.models || []);
			return list
				.filter(m => m.can_do_text_to_speech !== false)
				.map(m => ({ id: m.model_id, label: m.name ? `${m.model_id} — ${m.name}` : m.model_id }))
				.filter(m => m.id);
		}

		if (provider === 'google') {
			let base = baseOf('https://generativelanguage.googleapis.com/v1beta');
			let xhr = await this._request('GET', base + '/models', { 'x-goog-api-key': key || '' }, null, 'json');
			return (xhr.response?.models || [])
				.map(m => String(m.name || '').replace(/^models\//, ''))
				.filter(id => /tts/i.test(id))
				.map(id => ({ id, label: id }));
		}

		if (provider === 'openai') {
			let base = baseOf('https://api.openai.com/v1');
			// api.openai.com lists everything, so narrow to the speech-capable ones; a local
			// server usually lists only what it serves and the filter then matches nothing,
			// in which case the unfiltered list is the better answer.
			let xhr = await this._request('GET', base + '/models', bearer, null, 'json');
			let ids = (xhr.response?.data || []).map(m => m.id).filter(Boolean);
			let speech = ids.filter(id => /tts|speech|audio|voice/i.test(id));
			return (speech.length ? speech : ids).map(id => ({ id, label: id }));
		}

		return [];
	};

	// A Speechify voice lists a locale per model it supports; collapse those to bare language
	// codes so the reader offers the voice for every region of that language.
	this._speechifyLocales = function (v) {
		let langs = new Set();
		let add = (locale) => {
			if (typeof locale === 'string' && locale) langs.add(locale.split('-')[0].toLowerCase());
		};
		add(v.locale);
		for (let model of v.models || []) {
			for (let lang of model.languages || []) {
				add(typeof lang === 'string' ? lang : lang.locale);
			}
		}
		return langs.size ? [...langs] : ['en'];
	};

	this._elevenLabsLocales = function (v) {
		let locales = new Set();
		for (let lang of v.verified_languages || []) {
			if (lang.language) locales.add(lang.language);
		}
		if (v.labels?.language) locales.add(v.labels.language);
		if (!locales.size) {
			// Multilingual models handle everything; expose the common set
			return ['en', 'de', 'fr', 'es', 'it', 'nl', 'pt'];
		}
		return [...locales];
	};

	/* -------------------------------------------------------------- patching */

	this.patch = function () {
		let proto = Zotero.Sync.APIClient.prototype;
		if (_origVoices) return;

		_origVoices = proto.getReadAloudVoices;
		_origAudio = proto.getReadAloudAudio;
		let self = this;

		proto.getReadAloudVoices = async function (...args) {
			let empty = {
				voices: {},
				standardCreditsRemaining: null,
				premiumCreditsRemaining: null,
				devMode: false
			};
			let base;
			if (self.getPref('hideZoteroVoices') && self.isEnabled()) {
				base = empty;
			}
			else {
				try {
					base = await _origVoices.apply(this, args);
				}
				catch (e) {
					Zotero.logError(e);
					base = empty;
				}
			}

			if (!self.isEnabled()) return base;

			let catalog = self.buildCatalog();
			if (!catalog) return base;

			// A failed upstream call still leaves our voices usable, so drop its error
			let voices = (base && !base.error && base.voices) ? base.voices : {};
			for (let [tier, configs] of Object.entries(catalog)) {
				if (!Array.isArray(voices[tier])) voices[tier] = [];
				voices[tier].push(...configs);
			}
			return {
				voices,
				standardCreditsRemaining: base?.standardCreditsRemaining ?? null,
				premiumCreditsRemaining: base?.premiumCreditsRemaining ?? null,
				devMode: false
			};
		};

		proto.getReadAloudAudio = async function (segment, voiceID) {
			if (typeof voiceID === 'string' && voiceID.startsWith(PREFIX)) {
				return self.getAudio(segment, voiceID);
			}
			return _origAudio.apply(this, arguments);
		};

		Zotero.debug('BYOK TTS: patched Read Aloud API client');
	};

	this.unpatch = function () {
		if (!_origVoices) return;
		let proto = Zotero.Sync.APIClient.prototype;
		proto.getReadAloudVoices = _origVoices;
		proto.getReadAloudAudio = _origAudio;
		_origVoices = null;
		_origAudio = null;
		Zotero.debug('BYOK TTS: unpatched Read Aloud API client');
	};

	/**
	 * Drop the parent-process audio cache so edited provider settings take effect for text
	 * that has already been read once.
	 */
	this.clearAudioCache = async function () {
		let win = Zotero.getMainWindow();
		if (win?.caches) {
			await win.caches.delete('read-aloud');
		}
	};

	/* ------------------------------------------------------------- lifecycle */

	this.init = async function ({ rootURI, version }) {
		this.rootURI = rootURI;
		this.version = version;
		this.patch();
		this.Log?.session('startup');

		await Zotero.PreferencePanes.register({
			pluginID: 'zotero-voice-router@local',
			src: rootURI + 'prefs/pane.xhtml',
			scripts: [rootURI + 'prefs/pane.js'],
			stylesheets: [rootURI + 'prefs/pane.css'],
			label: 'Zotero Voice Router'
		});

		if (this.ReaderUI) this.ReaderUI.init();

		let reconcile = () => this.reconcileEnabledVoices().catch(e => Zotero.logError(e));
		// Voices added after Zotero has written an allowlist would otherwise stay hidden
		_prefObservers = ['voices', 'profiles', 'tier'].map(
			key => Zotero.Prefs.registerObserver(PREF + key, reconcile, true)
		);
		reconcile();
	};

	this.uninit = function () {
		for (let symbol of _prefObservers) {
			Zotero.Prefs.unregisterObserver(symbol);
		}
		_prefObservers = [];
		if (this.ReaderUI) this.ReaderUI.uninit();
		this.unpatch();
	};
};
