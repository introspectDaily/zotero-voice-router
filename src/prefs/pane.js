/* Zotero Voice Router — preferences pane */

// Zotero loads plugin pane scripts into a Cu.Sandbox whose prototype is the window, so a
// top-level `var` here is NOT visible to inline oncommand/onload handlers — those are compiled
// in window scope. Hanging the controller off Zotero (a real window global) is how the built-in
// panes stay reachable; see the assignment at the bottom of this file.
var Zotero_BYOK_TTS = {
	PREF: 'extensions.zotero.byokTTS.',

	DEFAULTS: {
		openai: {
			baseUrl: 'https://api.openai.com/v1',
			model: 'gpt-4o-mini-tts',
			// Bare language codes on purpose: the reader offers a region-tagged voice only for
			// documents in that exact region, but an untagged one for every region.
			voices: [
				{ id: 'alloy', label: 'Alloy', locales: ['en', 'de'] },
				{ id: 'nova', label: 'Nova', locales: ['en', 'de'] },
				{ id: 'onyx', label: 'Onyx', locales: ['en', 'de'] }
			]
		},
		openrouter: {
			baseUrl: 'https://openrouter.ai/api/v1',
			model: 'google/gemini-3.1-flash-tts-preview',
			voices: []
		},
		elevenlabs: {
			baseUrl: 'https://api.elevenlabs.io/v1',
			model: 'eleven_turbo_v2_5',
			voices: []
		},
		speechify: {
			baseUrl: 'https://api.speechify.ai/v1',
			model: 'simba-3.0',
			voices: []
		},
		azure: {
			baseUrl: 'westeurope',
			model: '',
			voices: [
				{ id: 'de-DE-KatjaNeural', label: 'Katja (de)', locales: ['de-DE'] },
				{ id: 'de-DE-ConradNeural', label: 'Conrad (de)', locales: ['de-DE'] },
				{ id: 'en-US-AvaNeural', label: 'Ava (en)', locales: ['en-US'] }
			]
		},
		google: {
			baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
			model: 'gemini-2.5-flash-preview-tts',
			voices: [
				{ id: 'Kore', label: 'Kore', locales: ['en', 'de'] },
				{ id: 'Puck', label: 'Puck', locales: ['en', 'de'] },
				{ id: 'Charon', label: 'Charon', locales: ['en', 'de'] }
			]
		},
		xiaomi: {
			baseUrl: 'https://api.xiaomimimo.com/v1',
			model: 'mimo-v2.5-tts',
			voices: [
				{ id: 'mimo_default', label: 'MiMo Default (zh/en)', locales: ['zh', 'en'] },
				{ id: '冰糖', label: '冰糖 (中文·女)', locales: ['zh'] },
				{ id: '茉莉', label: '茉莉 (中文·女)', locales: ['zh'] },
				{ id: '苏打', label: '苏打 (中文·男)', locales: ['zh'] },
				{ id: '白桦', label: '白桦 (中文·男)', locales: ['zh'] },
				{ id: 'Mia', label: 'Mia (EN·F)', locales: ['en'] },
				{ id: 'Chloe', label: 'Chloe (EN·F)', locales: ['en'] },
				{ id: 'Milo', label: 'Milo (EN·M)', locales: ['en'] },
				{ id: 'Dean', label: 'Dean (EN·M)', locales: ['en'] }
			]
		},
		cloudflare: { baseUrl: '', model: '', voices: [] },
		custom: { baseUrl: '', model: '', voices: [] }
	},

	// Defaults for a profile's own custom-endpoint fields. Legacy installs keep these in the
	// global custom.* preferences and are migrated into the profile on first use.
	CUSTOM_DEFAULTS: {
		method: 'POST',
		url: '',
		headers: '{"Content-Type":"application/json"}',
		body: '{"text":"{{text}}","voice":"{{voice}}"}',
		audioPath: '',
		mimeType: 'audio/mpeg',
		pcmSampleRate: '0'
	},

	async init() {
		// Zotero registers every plugin's locale/<lang>/*.ftl automatically; this pulls ours
		// into the preferences document so data-l10n-id resolves.
		try {
			window.MozXULElement.insertFTLIfNeeded('read-aloud-byok.ftl');
		}
		catch (e) {
			Zotero.logError(e);
		}

		let stamp = document.getElementById('byok-version');
		if (stamp) {
			document.l10n.setAttributes(stamp, 'byok-version-line', {
				plugin: Zotero.BYOKTTS.version || '?',
				zotero: Zotero.version
			});
		}

		await this.cacheMenuStrings();
		this.bindVoiceEditor();
		this.bindControls();
		this.renderSpeakers();
		this.renderCast();
		this.renderSentiments();
		this.buildEmotionPicker();
		this.setupProfiles();
		this.onProviderChange(true);
		this.refreshLogPath();
		this.refreshChannel();

		// Translate the nodes we built ourselves, plus anything inserted before the FTL landed
		try {
			await document.l10n.translateFragment(document.getElementById('byok-sticky').parentNode);
		}
		catch (e) {
			Zotero.logError(e);
		}
	},

	getPref(key) {
		return Zotero.Prefs.get(this.PREF + key, true);
	},

	setPref(key, value) {
		Zotero.Prefs.set(this.PREF + key, value, true);
	},

	/* ------------------------------------------------------------ profiles */

	/** Static provider -> l10n id map; the checker refuses dynamically concatenated ids. */
	PROVIDER_L10N: {
		openai: 'byok-provider-openai-short',
		openrouter: 'byok-provider-openrouter',
		elevenlabs: 'byok-provider-elevenlabs',
		speechify: 'byok-provider-speechify',
		azure: 'byok-provider-azure',
		google: 'byok-provider-google',
		xiaomi: 'byok-provider-xiaomi',
		cloudflare: 'byok-provider-cloudflare',
		custom: 'byok-provider-custom'
	},

	/** The profile the form below edits, or null while the legacy globals are in use. */
	profile() {
		return Zotero.BYOKTTS.getProfiles().find(p => p.id === this.selectedProfile) || null;
	},

	profileCfg() {
		let p = this.profile();
		if (!p) return null;
		return {
			provider: p.provider,
			baseUrl: p.baseUrl,
			apiKey: p.apiKey,
			model: p.model,
			cfAccountId: p.cfAccountId
		};
	},

	saveProfile(p) {
		let list = Zotero.BYOKTTS.getProfiles();
		let i = list.findIndex(x => x.id === p.id);
		if (i >= 0) list[i] = p;
		Zotero.BYOKTTS.saveProfiles(list);
	},

	/** Write a connection field to the selected profile, or to the globals when none is. */
	setField(key, value) {
		let p = this.profile();
		if (p) {
			p[key] = value;
			this.saveProfile(p);
		}
		else {
			this.setPref(key, value);
		}
	},

	setupProfiles() {
		let profiles = Zotero.BYOKTTS.getProfiles();
		if (!profiles.length && !this.getPref('profilesMigrated')) {
			profiles = Zotero.BYOKTTS.migrateToProfiles();
			this.setPref('profilesMigrated', true);
		}
		this.selectedProfile = profiles.length ? profiles[0].id : null;
		this.bindProfileFields();
		this.bindCustomFields();
		this.bindVoicesTextarea();
		this.renderProfiles();
		if (profiles.length) this.selectProfile(profiles[0].id);
		else {
			this.loadFormFromProfile();
			this.updateVisibility();
		}
	},

	/** The form edits the selected profile; push its values into the now-unbound controls. */
	loadFormFromProfile() {
		let p = this.profile();
		let val = (key, def, legacyFallback) => {
			let v;
			if (p) {
				v = p[key];
				if ((v === undefined || v === null) && legacyFallback) v = this.getPref(key);
			}
			else v = this.getPref(key);
			return v === undefined || v === null ? def : v;
		};
		let set = (id, value) => {
			let elem = document.getElementById(id);
			if (elem) elem.value = value;
		};
		set('byok-profile-name', val('name', ''));
		set('byok-provider', val('provider', 'openai'));
		set('byok-baseurl', val('baseUrl', ''));
		set('byok-apikey', val('apiKey', ''));
		set('byok-cfaccount', val('cfAccountId', ''));
		set('byok-model', val('model', ''));
		set('byok-format', val('format', 'mp3', true));
		set('byok-pcm-rate', val('pcmSampleRate', '24000', true));
		let custom = this.readCustom();
		set('byok-custom-method', custom.method);
		set('byok-custom-url', custom.url);
		set('byok-custom-headers', custom.headers);
		set('byok-custom-body', custom.body);
		set('byok-custom-audiopath', custom.audioPath);
		set('byok-custom-mime', custom.mimeType);
		set('byok-custom-pcm', custom.pcmSampleRate);
		this._invalidVoices = false;
		let ta = document.getElementById('byok-voices');
		if (ta) ta.value = JSON.stringify(this.readVoices() || [], null, 2);
		this.updateEditingHint();
	},

	/** Custom-endpoint fields live on the selected profile, with the old globals as fallback. */
	readCustom() {
		let p = this.profile();
		let out = {};
		for (let [key, def] of Object.entries(this.CUSTOM_DEFAULTS)) {
			let source = p
				? (p.custom && typeof p.custom === 'object' ? p.custom : null)
				: null;
			let value;
			if (source) value = source[key];
			else value = this.getPref('custom.' + key);
			out[key] = value === undefined || value === null ? def : value;
		}
		return out;
	},

	setCustomField(key, value) {
		let p = this.profile();
		if (p) {
			p.custom = Object.assign({}, this.readCustom(), { [key]: value });
			this.saveProfile(p);
		}
		else {
			this.setPref('custom.' + key, value);
		}
	},

	/** The connection controls no longer carry `preference=`; they follow the selected profile. */
	bindProfileFields() {
		let bind = (id, key, opts = {}) => {
			let elem = document.getElementById(id);
			if (!elem) return;
			let handler = () => {
				this.setField(key, elem.value);
				// Provider switching applies defaults and must happen after the new provider is
				// stored, otherwise loadFormFromProfile() puts the old value back in the menu.
				if (key === 'provider') {
					this.onProviderChange();
					this.refreshProfileSummary(this.selectedProfile);
				}
				else if (key === 'name') {
					this.refreshProfileSummary(this.selectedProfile);
					this.updateEditingHint();
				}
				else if (key === 'format') this.updateVisibility();
			};
			if (opts.commandOnly) elem.addEventListener('command', handler);
			else {
				elem.addEventListener('change', handler);
				if (opts.both || elem.localName === 'menulist') elem.addEventListener('command', handler);
			}
		};
		bind('byok-profile-name', 'name');
		bind('byok-provider', 'provider', { commandOnly: true });
		bind('byok-baseurl', 'baseUrl');
		bind('byok-apikey', 'apiKey');
		bind('byok-cfaccount', 'cfAccountId');
		bind('byok-model', 'model', { both: true });
		bind('byok-format', 'format', { commandOnly: true });
		bind('byok-pcm-rate', 'pcmSampleRate');
	},

	bindCustomFields() {
		let bind = (id, key) => {
			let elem = document.getElementById(id);
			if (!elem) return;
			let handler = () => this.setCustomField(key, elem.value);
			if (elem.localName === 'menulist') elem.addEventListener('command', handler);
			else elem.addEventListener('change', handler);
		};
		bind('byok-custom-method', 'method');
		bind('byok-custom-url', 'url');
		bind('byok-custom-headers', 'headers');
		bind('byok-custom-body', 'body');
		bind('byok-custom-audiopath', 'audioPath');
		bind('byok-custom-mime', 'mimeType');
		bind('byok-custom-pcm', 'pcmSampleRate');
	},

	/** The JSON voice editor writes the selected profile's list, not the global pref. */
	bindVoicesTextarea() {
		let ta = document.getElementById('byok-voices');
		if (!ta) return;
		ta.addEventListener('input', () => {
			let parsed = null;
			try {
				parsed = JSON.parse(ta.value || '[]');
			}
			catch (e) { /* invalid JSON stays in the box; the list view reports it */ }
			let valid = Array.isArray(parsed);
			this._invalidVoices = !valid;
			let p = this.profile();
			if (p) {
				if (valid) {
					let current = Zotero.BYOKTTS.getProfile(p.id) || p;
					current.voices = parsed;
					this.saveProfile(current);
				}
			}
			else {
				this.setPref('voices', ta.value);
			}
			if (valid) {
				this.renderVoiceRows();
				this.renderSpeakers();
				this.renderCast();
				if (p) this.refreshProfileSummary(p.id);
			}
		});
	},

	setProviderLabel(node, provider) {
		if (!node) return;
		node.textContent = provider || 'openai';
		let provId = this.PROVIDER_L10N[provider] || 'byok-provider-openai-short';
		document.l10n.formatMessages([{ id: provId }])
			.then(([msg]) => {
				let text = msg?.attributes?.find(a => a.name === 'label')?.value || msg?.value;
				if (text) node.textContent = text;
			})
			.catch(() => {});
	},

	refreshProfileSummary(id) {
		let p = id ? Zotero.BYOKTTS.getProfile(id) : null;
		let card = id && this._cards && this._cards[id];
		if (!p || !card) return;
		card.cb.checked = p.enabled !== false;
		card.caret.textContent = p.id === this.selectedProfile ? '●' : '○';
		card.header.className = 'byok-profile-row' + (p.id === this.selectedProfile ? ' byok-selected' : '');
		card.card.className = 'byok-profile-card' + (p.id === this.selectedProfile ? ' byok-expanded' : '');
		card.name.textContent = p.name || p.id;
		this.setProviderLabel(card.prov, p.provider);
		let count = Array.isArray(p.voices) ? p.voices.length : 0;
		card.count.textContent = String(count);
		try {
			document.l10n.setAttributes(card.count, 'byok-profile-voices', { n: count });
		}
		catch (e) { /* keep the numeric fallback */ }
	},

	renderProfiles() {
		let box = document.getElementById('byok-profile-rows');
		if (!box) return;
		// Rebuilt from scratch on every render: cached card elements belong to a previous
		// document instance once the pane is reopened, and updating those leaves the visible
		// list empty
		box.replaceChildren();
		this._cards = {};
		for (let p of Zotero.BYOKTTS.getProfiles()) {
			let selected = p.id === this.selectedProfile;
			// HTML grid row: XUL hbox could not keep the name/provider/count columns apart in
			// Zotero 10, so the labels overlapped once the provider label was long (OpenAI…).
			let card = document.createElement('div');
			card.className = 'byok-profile-card' + (selected ? ' byok-expanded' : '');
			let header = document.createElement('div');
			header.className = 'byok-profile-row' + (selected ? ' byok-selected' : '');
			let caret = document.createElement('span');
			caret.className = 'byok-profile-caret';
			caret.textContent = selected ? '●' : '○';
			let cb = document.createXULElement('checkbox');
			cb.checked = p.enabled !== false;
			let name = document.createElement('span');
			name.className = 'byok-profile-name';
			name.textContent = p.name || p.id;
			let prov = document.createElement('span');
			prov.className = 'byok-profile-provider';
			this.setProviderLabel(prov, p.provider);
			let count = document.createElement('span');
			count.className = 'byok-profile-count';
			let n = Array.isArray(p.voices) ? p.voices.length : 0;
			count.textContent = String(n);
			try {
				document.l10n.setAttributes(count, 'byok-profile-voices', { n });
			}
			catch (e) { /* keep the numeric fallback */ }
			let del = document.createXULElement('button');
			document.l10n.setAttributes(del, 'byok-profile-delete');
			header.append(caret, cb, name, prov, count, del);
			card.append(header);
			box.append(card);
			this._cards[p.id] = { card, header, caret, cb, name, prov, count, del };

			// The row selects the profile shown in the form below; its own controls must not bubble
			for (let el of [cb, del]) {
				el.addEventListener('click', (ev) => ev.stopPropagation());
			}
			header.addEventListener('click', () => this.selectProfile(p.id));
			cb.addEventListener('command', (ev) => {
				ev.stopPropagation();
				let current = Zotero.BYOKTTS.getProfile(p.id) || p;
				current.enabled = cb.checked;
				this.saveProfile(current);
				// enabling/disabling changes the merged voice list all pickers draw from
				this.renderSpeakers();
				this.renderCast();
			});
			del.addEventListener('command', (ev) => {
				ev.stopPropagation();
				let list = Zotero.BYOKTTS.getProfiles().filter(x => x.id !== p.id);
				Zotero.BYOKTTS.saveProfiles(list);
				if (this.selectedProfile === p.id) {
					this.selectedProfile = list.length ? list[0].id : null;
				}
				this.renderProfiles();
				this.loadFormFromProfile();
				this.updateVisibility();
				this.renderSpeakers();
				this.renderCast();
			});
		}
	},

	updateEditingHint() {
		let editing = document.getElementById('byok-profile-editing');
		if (!editing) return;
		let profile = this.profile();
		editing.hidden = !profile;
		if (!profile) return;
		try {
			document.l10n.setAttributes(editing, 'byok-profile-editing',
				{ name: profile.name || profile.id });
		}
		catch (e) {
			editing.textContent = 'Editing: ' + (profile.name || profile.id);
		}
	},

	selectProfile(id) {
		if (!Zotero.BYOKTTS.getProfile(id)) return;
		this.selectedProfile = id;
		this.renderProfiles();
		this.loadFormFromProfile();
		this.updateVisibility();
	},

	addProfile() {
		let list = Zotero.BYOKTTS.getProfiles();
		let n = list.length + 1;
		while (list.some(x => x.name === 'Profile ' + n)) n++;
		let defaults = this.DEFAULTS.openai;
		let p = {
			id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
			name: 'Profile ' + n,
			enabled: true,
			provider: 'openai',
			baseUrl: defaults.baseUrl,
			apiKey: '',
			model: defaults.model,
			cfAccountId: '',
			format: 'mp3',
			pcmSampleRate: '24000',
			custom: Object.assign({}, this.CUSTOM_DEFAULTS),
			voices: defaults.voices.map(v => Object.assign({}, v, { locales: [...v.locales] }))
		};
		list.push(p);
		Zotero.BYOKTTS.saveProfiles(list);
		this.selectedProfile = p.id;
		this.selectProfile(p.id);
		this.renderSpeakers();
		this.renderCast();
	},

	// Messages land in a readonly textarea rather than a <description> so they can be selected
	// and copied — provider errors are the whole point of reading them.
	/** Localised message by id; falls back to the id so nothing renders blank. */
	async msg(id, args) {
		try {
			return (await document.l10n.formatValue(id, args)) || id;
		}
		catch (e) {
			return id;
		}
	},

	/**
	 * Menus are built at the moment they open, and a label set through Fluent then is not
	 * resolved in time — the entry renders blank, which looks exactly like a missing submenu.
	 * Resolving the handful of strings once, up front, avoids the whole problem.
	 */
	async cacheMenuStrings() {
		this._strings = {};
		let ids = [
			'byok-test-menu-voice', 'byok-test-menu-language', 'byok-test-menu-text',
			'byok-test-menu-first', 'byok-test-menu-voice-default',
			'byok-doc-sentiment-none',
			...this.EMOTIONS.map(([groupId]) => groupId)
		];
		for (let id of ids) this._strings[id] = await this.msg(id);
	},

	string(id) {
		return (this._strings && this._strings[id]) || id;
	},

	async statusL10n(id, args, isError) {
		this.status(await this.msg(id, args), isError);
	},

	status(message, isError) {
		let elem = document.getElementById('byok-status');
		let box = document.getElementById('byok-status-box');
		if (!elem) return;
		elem.value = message || '';
		elem.classList.toggle('byok-error', !!isError);
		if (box) box.hidden = !message;
		if (message) this.setState(isError ? 'error' : 'ok', message);
	},

	/**
	 * Colour the sticky button by the last outcome and put the gist beside it, so a run started
	 * from up here reports back without dragging the reader down to the output panel.
	 */
	setState(state, message) {
		let button = document.getElementById('byok-test-sticky');
		let summary = document.getElementById('byok-sticky-summary');
		if (button) {
			button.classList.remove('byok-state-idle', 'byok-state-ok', 'byok-state-error');
			button.classList.add('byok-state-' + state);
		}
		if (!summary) return;
		let firstLine = String(message || '').split('\n')[0];
		summary.textContent = firstLine.length > 110 ? firstLine.slice(0, 110) + '…' : firstLine;
		summary.classList.toggle('byok-error', state === 'error');
	},

	/** Show the bar's separating line only once content has scrolled beneath it. */
	bindStickyLine() {
		let bar = document.getElementById('byok-sticky');
		if (!bar) return;
		let scroller = bar.parentElement;
		while (scroller && scroller.scrollHeight <= scroller.clientHeight + 1) {
			scroller = scroller.parentElement;
		}
		if (!scroller) return;
		let update = () => bar.classList.toggle('byok-stuck', scroller.scrollTop > 2);
		scroller.addEventListener('scroll', update, { passive: true });
		update();
	},

	/** Scroll to the test controls and leave focus there. */
	jumpToTest() {
		let section = document.getElementById('byok-maintenance');
		if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
		let button = document.getElementById('byok-test');
		if (button) setTimeout(() => button.focus(), 250);
	},

	copyStatus() {
		let elem = document.getElementById('byok-status');
		let text = elem && elem.value;
		if (!text) return;
		Zotero.Utilities.Internal.copyTextToClipboard(text);
		let button = document.getElementById('byok-copy-status');
		if (button) {
			let previous = button.label;
			document.l10n.setAttributes(button, 'byok-copied');
			setTimeout(() => document.l10n.setAttributes(button, 'byok-copy-message'), 1500);
			void previous;
		}
	},

	/* -------------------------------------------------------------- models */

	// Offered before anything has been fetched, so the dropdown is useful without a key
	KNOWN_MODELS: {
		openai: ['gpt-4o-mini-tts', 'tts-1', 'tts-1-hd'],
		openrouter: [
			'google/gemini-3.1-flash-tts-preview',
			'deepgram/aura-2',
			'microsoft/mai-voice-2-flash',
			'mistralai/voxtral-mini-tts-2603',
			'x-ai/grok-voice-tts-1.0',
			'hexgrad/kokoro-82m'
		],
		elevenlabs: ['eleven_turbo_v2_5', 'eleven_multilingual_v2', 'eleven_flash_v2_5'],
		speechify: ['simba-3.0', 'simba-3.2', 'simba-english', 'simba-multilingual'],
		google: ['gemini-2.5-flash-preview-tts', 'gemini-2.5-pro-preview-tts'],
		xiaomi: ['mimo-v2.5-tts', 'mimo-v2.5-tts-voicedesign', 'mimo-v2.5-tts-voiceclone'],
		cloudflare: [],
		azure: [],
		custom: []
	},

	/** Fill the Model combobox, keeping whatever is typed as the current value. */
	fillModelList(models) {
		let popup = document.getElementById('byok-model-popup');
		let list = document.getElementById('byok-model');
		if (!popup || !list) return;
		// The Model field is profile-owned now; only the legacy no-profile path reads the global
		// preference. Never let another profile's/legacy value silently populate a new profile.
		let current = list.value;
		if (!current) {
			let p = this.profile();
			current = p ? (p.model || '') : (this.getPref('model') || '');
		}
		popup.replaceChildren();
		for (let model of models) {
			let item = document.createXULElement('menuitem');
			item.setAttribute('value', model.id);
			item.setAttribute('label', model.label || model.id);
			popup.append(item);
		}
		// An editable menulist clears itself when its items change
		list.value = current;
	},

	resetModelList() {
		let provider = this.controlValue('byok-provider', 'provider') || 'openai';
		let known = this.KNOWN_MODELS[provider] || [];
		this.fillModelList(known.map(id => ({ id, label: id })));
	},

	async loadModels() {
		this.statusL10n('byok-msg-loading-models');
		try {
			let models = await Zotero.BYOKTTS.fetchRemoteModels(this.profileCfg());
			if (!models.length) {
				this.resetModelList();
				this.statusL10n('byok-msg-models-none', null, true);
				return;
			}
			this.fillModelList(models);
			this.statusL10n('byok-msg-models-loaded', { count: models.length });
		}
		catch (e) {
			Zotero.logError(e);
			this.resetModelList();
			this.statusL10n('byok-msg-models-failed', { detail: await this._describe(e) }, true);
		}
	},

	/* ---------------------------------------------------------- test menu */

	/**
	 * Right-click menu on the test buttons: which voice, which language, and optionally a
	 * phrase of your own instead of the built-in sample.
	 */
	buildTestMenu(popup) {
		// Built synchronously on purpose. XUL sizes a popup when it opens, so awaiting a string
		// here left the menu laid out before its items existed and the submenus never appeared.
		// Labels go on through setAttributes, which Fluent fills in without us waiting.
		popup.replaceChildren();
		let voices = Zotero.BYOKTTS.getVoices();
		let chosenVoice = this.getPref('test.voice') || '';
		let chosenLocale = this.getPref('test.locale') || '';

		let submenu = (id) => {
			let menu = document.createXULElement('menu');
			menu.id = id;
			menu.setAttribute('label', this.string(id));
			let child = document.createXULElement('menupopup');
			child.id = id + '-popup';
			menu.append(child);
			popup.append(menu);
			return child;
		};
		let option = (label, checked, onCommand, parent) => {
			let item = document.createXULElement('menuitem');
			item.setAttribute('type', 'radio');
			item.setAttribute('name', parent === popup ? 'byok-test' : 'byok-test-' + parent.id);
			item.setAttribute('label', typeof label === 'string' ? label : this.string(label.id));
			if (checked) item.setAttribute('checked', 'true');
			item.addEventListener('command', onCommand);
			(parent || popup).append(item);
			return item;
		};

		// Voices and languages go into submenus — a provider list can run to ninety entries,
		// which as one flat menu is taller than the screen
		let voiceMenu = submenu('byok-test-menu-voice');
		option({ id: 'byok-test-menu-first' }, !chosenVoice,
			() => this.setPref('test.voice', ''), voiceMenu);
		for (let voice of voices) {
			option(voice.label || voice.id, chosenVoice === voice.id,
				() => this.setPref('test.voice', voice.id), voiceMenu);
		}

		let languageMenu = submenu('byok-test-menu-language');
		let locales = [...new Set(voices.flatMap(v => v.locales || []))];
		option({ id: 'byok-test-menu-voice-default' }, !chosenLocale,
			() => this.setPref('test.locale', ''), languageMenu);
		for (let locale of locales) {
			option(locale, chosenLocale === locale,
				() => this.setPref('test.locale', locale), languageMenu);
		}

		popup.append(document.createXULElement('menuseparator'));
		let custom = document.createXULElement('menuitem');
		custom.setAttribute('label', this.string('byok-test-menu-text'));
		custom.addEventListener('command', () => this.promptTestText());
		popup.append(custom);
	},

	promptTestText() {
		let current = this.getPref('test.text') || '';
		let result = { value: current };
		let title = 'Zotero Voice Router';
		let prompts = typeof Services !== "undefined" && Services.prompt;
		if (!prompts) return;
		let ok = prompts.prompt(window, title,
			// Fluent cannot be awaited from a prompt callback, so this one string is inline
			'Text to speak when testing (leave empty for the built-in sample):', result, null, {});
		if (ok) this.setPref('test.text', result.value.trim());
	},

	/* ------------------------------------------------------- speaking style */

	/**
	 * Tags that have been tried and behave, taken from the plugin so the skip rules and this
	 * picker cannot drift apart. They are English words the model reads as direction rather
	 * than speaking, so the text is never translated — only the group headings are.
	 */
	get EMOTIONS() {
		return Zotero.BYOKTTS.EMOTIONS || [];
	},

	/**
	 * A XUL menulist, not an html:select — the HTML control renders as a flat grey box in the
	 * preferences window and looks nothing like the menus beside it. XUL has no optgroup, so
	 * disabled items stand in as group headings.
	 */
	/**
	 * A button with a menu rather than a dropdown list: inserting a tag is an action, not a
	 * lasting choice, and each register gets its own flyout so the whole set is never one
	 * column taller than the screen. Built synchronously — XUL sizes a popup as it opens, and
	 * awaiting a string here leaves the submenus empty at that moment.
	 */
	buildEmotionPicker() {
		let popup = document.getElementById('byok-emotion-popup');
		if (!popup) return;
		popup.replaceChildren();

		for (let [groupId, tags] of this.EMOTIONS) {
			let menu = document.createXULElement('menu');
			menu.setAttribute('label', this.string(groupId));
			let child = document.createXULElement('menupopup');
			for (let tag of tags) {
				let item = document.createXULElement('menuitem');
				item.setAttribute('label', `[${tag}]`);
				item.addEventListener('command', () => this.insertStyleTag(`[${tag}]`));
				child.append(item);
			}
			menu.append(child);
			popup.append(menu);
		}
	},

	/** Drop a tag in at the cursor and let the preference binding pick the change up. */
	insertStyleTag(tag) {
		let area = document.getElementById('byok-style-prompt');
		if (!area) return;
		let text = area.value || '';
		let start = area.selectionStart ?? text.length;
		let end = area.selectionEnd ?? text.length;
		// Keep words apart without piling up spaces when inserting mid-sentence
		let before = text.slice(0, start);
		let after = text.slice(end);
		let lead = before && !/\s$/.test(before) ? ' ' : '';
		let trail = after && !/^\s/.test(after) ? ' ' : '';
		area.value = before + lead + tag + trail + after;
		let caret = (before + lead + tag).length;
		area.setSelectionRange?.(caret, caret);
		// 'input' is what Zotero listens for to write the preference
		area.dispatchEvent(new Event('input', { bubbles: true }));
		area.focus();
	},

	/* ----------------------------------------------------------- speakers */

	readSpeakers() {
		try {
			let parsed = JSON.parse(this.getPref('speakers') || '[]');
			return Array.isArray(parsed) ? parsed : [];
		}
		catch (e) {
			return [];
		}
	},

	writeSpeakers(speakers) {
		this.setPref('speakers', JSON.stringify(speakers));
		this.renderSpeakerRows();
	},

	renderSpeakers() {
		this.renderSpeakerRows();
		this.renderDefaultSpeaker();
	},

	renderSpeakerRows() {
		let host = document.getElementById('byok-speakers-rows');
		let empty = document.getElementById('byok-speakers-empty');
		if (!host) return;
		let speakers = this.readSpeakers();
		let voices = Zotero.BYOKTTS.getVoices();
		host.replaceChildren();
		if (empty) empty.hidden = speakers.length > 0;

		speakers.forEach((speaker, index) => {
			let row = document.createElement('div');
			row.className = 'byok-speaker-row';

			let tag = document.createElement('input');
			tag.type = 'text';
			tag.value = speaker.tag || '';
			tag.placeholder = 'Mara';
			tag.addEventListener('change', () => {
				let all = this.readSpeakers();
				all[index] = Object.assign({}, all[index], { tag: tag.value.trim() });
				this.writeSpeakers(all);
			});

			// A menulist rather than free text: the voice has to exist to be usable
			let picker = document.createXULElement('menulist');
			picker.setAttribute('native', 'true');
			let popup = document.createXULElement('menupopup');
			for (let voice of voices) {
				let item = document.createXULElement('menuitem');
				item.setAttribute('value', voice.id);
				item.setAttribute('label', voice.label || voice.id);
				popup.append(item);
			}
			picker.append(popup);
			picker.addEventListener('command', () => {
				let all = this.readSpeakers();
				all[index] = Object.assign({}, all[index], { voice: picker.value });
				this.writeSpeakers(all);
			});

			let remove = document.createElement('button');
			remove.type = 'button';
			remove.className = 'byok-voice-remove';
			remove.textContent = '✕';
			document.l10n.setAttributes(remove, 'byok-voices-remove');
			remove.addEventListener('click', () => {
				let all = this.readSpeakers();
				all.splice(index, 1);
				this.writeSpeakers(all);
			});

			row.append(tag, picker, remove);
			host.append(row);
			// Set after insertion, or the menulist has no items to match against yet
			picker.value = speaker.voice || (voices[0] && voices[0].id) || '';
		});
	},

	/** The voice used for anything no speaker tag claims. */
	renderDefaultSpeaker() {
		let list = document.getElementById('byok-speakers-default');
		let popup = document.getElementById('byok-speakers-default-popup');
		if (!list || !popup) return;
		let chosen = this.getPref('speakers.default') || '';
		popup.replaceChildren();

		let none = document.createXULElement('menuitem');
		none.setAttribute('value', '');
		none.setAttribute('label', this.string('byok-speakers-default-none'));
		popup.append(none);
		for (let voice of Zotero.BYOKTTS.getVoices()) {
			let item = document.createXULElement('menuitem');
			item.setAttribute('value', voice.id);
			item.setAttribute('label', voice.label || voice.id);
			popup.append(item);
		}
		list.value = chosen;
		if (!list._byokBound) {
			list._byokBound = true;
			list.addEventListener('command', () => this.setPref('speakers.default', list.value));
		}
	},

	addSpeaker() {
		let voices = Zotero.BYOKTTS.getVoices();
		let speakers = this.readSpeakers();
		speakers.push({ tag: '', voice: (voices[0] && voices[0].id) || '' });
		this.writeSpeakers(speakers);
	},

	/** The document mood offered in narrator mode: the same tags that are known to work. */
	renderSentiments() {
		let popup = document.getElementById('byok-sentiment-popup');
		let list = document.getElementById('byok-sentiment');
		if (!popup || !list) return;
		let chosen = this.getPref('sentiment') || '';
		popup.replaceChildren();
		let none = document.createXULElement('menuitem');
		none.setAttribute('value', '');
		none.setAttribute('label', this.string('byok-doc-sentiment-none'));
		popup.append(none);
		for (let [, tags] of this.EMOTIONS) {
			for (let tag of tags) {
				let item = document.createXULElement('menuitem');
				item.setAttribute('value', tag);
				item.setAttribute('label', tag);
				popup.append(item);
			}
		}
		// Set after the items exist, or the menulist has nothing to match the value against
		list.value = chosen;
	},

	/* -------------------------------------------------------------- casting */

	readCast() {
		try {
			let parsed = JSON.parse(this.getPref('cast.voices') || '[]');
			return Array.isArray(parsed) ? parsed.filter(id => typeof id === 'string') : [];
		}
		catch (e) {
			return [];
		}
	},

	writeCast(ids) {
		this.setPref('cast.voices', JSON.stringify(ids));
		// A changed rotation has to be renumbered before the next segment is spoken
		Zotero.BYOKTTS.Cast?.invalidate();
		this.renderCast();
	},

	/**
	 * The rotation is an ordered list rather than a set of checkboxes: which voice opens the
	 * document and which answers it is worth being able to choose, and a set cannot express that.
	 */
	renderCast() {
		let host = document.getElementById('byok-cast-rows');
		let empty = document.getElementById('byok-cast-empty');
		if (!host) return;
		let ids = this.readCast();
		let voices = Zotero.BYOKTTS.getVoices();
		let off = (this.controlValue('byok-cast-mode', 'cast.mode') || 'off') === 'off';
		host.replaceChildren();

		// One voice cannot alternate with itself, so say so rather than looking merely empty
		if (empty) {
			empty.hidden = !(ids.length < 2);
			document.l10n.setAttributes(empty,
				ids.length ? 'byok-cast-needs-two' : 'byok-cast-empty');
		}
		// The container is a plain box, whose `disabled` property reflects to nothing the
		// stylesheet can see, so the attribute is set explicitly
		if (off) host.setAttribute('disabled', 'true');
		else host.removeAttribute('disabled');
		let add = document.getElementById('byok-cast-add');
		if (add) add.disabled = off;

		ids.forEach((id, index) => {
			let row = document.createElement('div');
			row.className = 'byok-speaker-row byok-cast-row';

			let turn = document.createElement('span');
			turn.className = 'byok-cast-turn';
			turn.textContent = String(index + 1);

			let picker = document.createXULElement('menulist');
			picker.setAttribute('native', 'true');
			let popup = document.createXULElement('menupopup');
			for (let voice of voices) {
				let item = document.createXULElement('menuitem');
				item.setAttribute('value', voice.id);
				item.setAttribute('label', voice.label || voice.id);
				popup.append(item);
			}
			picker.append(popup);
			picker.addEventListener('command', () => {
				let all = this.readCast();
				all[index] = picker.value;
				this.writeCast(all);
			});

			let remove = document.createElement('button');
			remove.type = 'button';
			remove.className = 'byok-voice-remove';
			remove.textContent = '✕';
			document.l10n.setAttributes(remove, 'byok-voices-remove');
			remove.addEventListener('click', () => {
				let all = this.readCast();
				all.splice(index, 1);
				this.writeCast(all);
			});

			row.append(turn, picker, remove);
			host.append(row);
			picker.value = id || (voices[0] && voices[0].id) || '';
		});
	},

	addCastVoice() {
		let voices = Zotero.BYOKTTS.getVoices();
		let ids = this.readCast();
		// Offer the next unused voice, so adding two rows does not produce the same voice twice
		let next = voices.find(v => !ids.includes(v.id)) || voices[0];
		ids.push((next && next.id) || '');
		this.writeCast(ids);
	},

	/* ------------------------------------------------------------- voices */

	readVoices() {
		if (this._invalidVoices) return null;
		let p = this.profile();
		let raw = p ? p.voices : this.getPref('voices');
		if (Array.isArray(raw)) return raw;
		try {
			let parsed = JSON.parse(raw || '[]');
			return Array.isArray(parsed) ? parsed : [];
		}
		catch (e) {
			return null; // unparseable — the list view cannot represent it
		}
	},

	writeVoices(voices) {
		this._invalidVoices = false;
		let p = this.profile();
		if (p) {
			p.voices = voices;
			this.saveProfile(p);
		}
		else {
			this.setPref('voices', JSON.stringify(voices, null, 2));
		}
		let ta = document.getElementById('byok-voices');
		if (ta) ta.value = JSON.stringify(voices, null, 2);
		this.renderVoiceRows();
		this.renderHighlight();
		// The speaker rows and the rotation both pick their voices from this list
		this.renderSpeakers();
		this.renderCast();
		if (p) this.refreshProfileSummary(p.id);
	},

	/**
	 * Listen for the controls that change what is shown.
	 *
	 * These were inline oncommand attributes, which XUL compiles when the element is parsed —
	 * before Zotero attaches the listener that writes the preference. Registering here, during
	 * load, puts us behind Zotero's listener, so the preference is already written by the time
	 * we look. controlValue() still reads the element as a belt to this braces.
	 */
	bindControls() {
		let on = (id, handler) => {
			let elem = document.getElementById(id);
			if (elem) elem.addEventListener('command', handler);
		};
		// Provider and audio-format changes are handled in bindProfileFields(), where the value
		// can be stored in the profile before defaults/visibility are recomputed.
		// Switching the rotation off greys the list; switching the unit renumbers the document
		on('byok-cast-mode', () => {
			Zotero.BYOKTTS.Cast?.invalidate();
			this.renderCast();
		});
		on('byok-voices-view', () => this.updateVoicesView());

		// Zotero populates preference-bound controls from a timer that runs after this, and an
		// unset radiogroup reports its first radio in the meantime — which is why the JSON view
		// was never restored. Re-read once the real value lands.
		let view = document.getElementById('byok-voices-view');
		if (view) view.addEventListener('syncfrompreference', () => this.updateVoicesView());

		// preferences.js converts oncommand attributes on a parsed fragment and nothing else,
		// so onpopupshowing in the markup never becomes a listener
		let testMenu = document.getElementById('byok-test-menu');
		if (testMenu) testMenu.addEventListener('popupshowing', () => this.buildTestMenu(testMenu));

		this.bindStickyLine();
	},

	bindVoiceEditor() {
		let area = document.getElementById('byok-voices');
		if (!area) return;
		// Input is parsed and saved by bindVoicesTextarea(), which then refreshes the list view;
		// this listener only repaints the syntax layer behind the transparent textarea.
		area.addEventListener('input', () => this.renderHighlight());
		area.addEventListener('syncfrompreference', () => {
			this._invalidVoices = false;
			this.renderHighlight();
			this.renderVoiceRows();
		});
		// Keep the highlight layer aligned while scrolling the textarea
		area.addEventListener('scroll', () => {
			let pre = document.getElementById('byok-voices-highlight');
			if (pre) {
				pre.scrollTop = area.scrollTop;
				pre.scrollLeft = area.scrollLeft;
			}
		});
	},

	/**
	 * Read a control's own value rather than its preference.
	 *
	 * XUL compiles an inline oncommand attribute when the element is parsed, which is before
	 * Zotero attaches the listener that writes the preference — so a handler reading the pref
	 * sees the previous value and the UI lags one click behind. The element itself is always
	 * current.
	 */
	controlValue(id, fallbackPref) {
		let elem = document.getElementById(id);
		// A radiogroup that has not been populated yet reports its first radio rather than
		// nothing, so only trust it once something is actually selected.
		if (elem && elem.localName === 'radiogroup' && !elem.selectedItem) {
			return this.getPref(fallbackPref);
		}
		let value = elem && elem.value;
		if (value === undefined || value === null || value === '') {
			let p = this.profile();
			if (p && fallbackPref && p[fallbackPref] !== undefined && p[fallbackPref] !== null) {
				return p[fallbackPref];
			}
			return this.getPref(fallbackPref);
		}
		return value;
	},

	updateVoicesView() {
		let view = this.controlValue('byok-voices-view', 'voicesView') === 'json' ? 'json' : 'list';
		let list = document.getElementById('byok-voices-list-view');
		let json = document.getElementById('byok-voices-json-view');
		if (list) list.hidden = view !== 'list';
		if (json) json.hidden = view !== 'json';
		let tidy = document.getElementById('byok-format-voices');
		if (tidy) tidy.hidden = view !== 'json';
		if (view === 'json') this.renderHighlight();
		else this.renderVoiceRows();
	},

	/** Rebuild the rendered rows from the JSON pref. */
	renderVoiceRows() {
		let host = document.getElementById('byok-voices-rows');
		let empty = document.getElementById('byok-voices-empty');
		if (!host) return;
		let voices = this.readVoices();

		host.replaceChildren();
		if (voices === null) {
			// Malformed JSON: say so rather than silently showing an empty editor
			if (empty) {
				empty.hidden = false;
				document.l10n.setAttributes(empty, 'byok-msg-json-invalid-list');
			}
			return;
		}
		if (empty) {
			empty.hidden = voices.length > 0;
			document.l10n.setAttributes(empty, 'byok-voices-empty');
		}

		voices.forEach((voice, index) => {
			let row = document.createElement('div');
			row.className = 'byok-voice-row';

			let field = (value, placeholder, onChange) => {
				let input = document.createElement('input');
				input.type = 'text';
				input.value = value ?? '';
				input.placeholder = placeholder;
				input.addEventListener('change', () => onChange(input.value));
				return input;
			};

			row.append(
				field(voice.id, 'nova', (value) => {
					let all = this.readVoices() || [];
					all[index] = Object.assign({}, all[index], { id: value.trim() });
					this.writeVoices(all);
				}),
				field(voice.label, voice.id || '', (value) => {
					let all = this.readVoices() || [];
					all[index] = Object.assign({}, all[index], { label: value.trim() });
					this.writeVoices(all);
				}),
				field((voice.locales || []).join(', '), 'en, de', (value) => {
					let all = this.readVoices() || [];
					let locales = value.split(',').map(s => s.trim()).filter(Boolean);
					all[index] = Object.assign({}, all[index], { locales });
					this.writeVoices(all);
				})
			);

			let remove = document.createElement('button');
			remove.type = 'button';
			remove.className = 'byok-voice-remove';
			remove.textContent = '✕';
			document.l10n.setAttributes(remove, 'byok-voices-remove');
			remove.addEventListener('click', () => {
				let all = this.readVoices() || [];
				all.splice(index, 1);
				this.writeVoices(all);
			});
			row.append(remove);
			host.append(row);
		});
	},

	addVoice() {
		let voices = this.readVoices();
		if (voices === null) {
			this.statusL10n('byok-msg-json-fix-first', null, true);
			return;
		}
		voices.push({ id: '', label: '', locales: ['en'] });
		this.writeVoices(voices);
		let rows = document.getElementById('byok-voices-rows');
		let last = rows && rows.lastElementChild;
		if (last) last.querySelector('input')?.focus();
	},

	/**
	 * Paint the JSON behind the textarea. A textarea cannot render colour itself, so a <pre>
	 * with the same metrics sits underneath and the textarea's own text is made transparent.
	 */
	renderHighlight() {
		let area = document.getElementById('byok-voices');
		let pre = document.getElementById('byok-voices-highlight');
		if (!area || !pre) return;

		// The textarea can be value-less for a tick before the preference binding populates it
		let source = area.value || '';
		let pieces = [];
		// key | string | number | literal | punctuation, in that order
		let token = /("(?:[^"\\]|\\.)*"\s*:)|("(?:[^"\\]|\\.)*")|(-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)|\b(true|false|null)\b|([{}\[\],:])/g;
		let last = 0;
		let match;
		while ((match = token.exec(source)) !== null) {
			pieces.push([null, source.slice(last, match.index)]);
			let cls = match[1] ? 'k' : match[2] ? 's' : match[3] ? 'n' : match[4] ? 'b' : 'p';
			pieces.push([cls, match[0]]);
			last = match.index + match[0].length;
		}
		// A trailing newline keeps the last line visible when the textarea scrolls to the end
		pieces.push([null, source.slice(last) + '\n']);

		// Built as nodes rather than assigned as innerHTML: markup parsing is the sort of thing
		// a chrome document can refuse, and a silent failure here shows as an empty editor.
		let container = pre.closest ? pre.closest('.byok-code') : pre.parentNode;
		try {
			let fragment = document.createDocumentFragment();
			for (let [cls, text] of pieces) {
				if (!text) continue;
				if (!cls) {
					fragment.append(document.createTextNode(text));
					continue;
				}
				let span = document.createElement('span');
				span.className = 'byok-t-' + cls;
				span.textContent = text;
				fragment.append(span);
			}
			pre.replaceChildren(fragment);
			// The textarea's own text is only hidden once something is definitely painted
			// underneath it — otherwise a failed render leaves the editor looking empty.
			container?.classList.add('byok-highlighted');
		}
		catch (e) {
			Zotero.logError(e);
			container?.classList.remove('byok-highlighted');
			return;
		}
		pre.scrollTop = area.scrollTop;
		pre.scrollLeft = area.scrollLeft;
	},

	/* ------------------------------------------------------------ provider */

	/**
	 * Swap in sensible defaults for the newly selected provider, but never overwrite a value
	 * the user typed themselves — only empties and other providers' defaults.
	 */
	onProviderChange(initialLoad) {
		let provider = this.controlValue('byok-provider', 'provider') || 'openai';
		let defaults = this.DEFAULTS[provider] || this.DEFAULTS.openai;

		if (!initialLoad) {
			let p = this.profile();
			for (let field of ['baseUrl', 'model']) {
				let current = String((p ? p[field] : this.getPref(field)) ?? '');
				let isOtherDefault = Object.values(this.DEFAULTS).some(d => d[field] && d[field] === current);
				if (!current || isOtherDefault) {
					this.setField(field, defaults[field]);
				}
			}
			let voices = this.readVoices() || [];
			let isOtherVoiceDefault = Object.values(this.DEFAULTS).some(
				d => d.voices.length && JSON.stringify(d.voices) === JSON.stringify(voices)
			);
			if ((!voices.length || isOtherVoiceDefault) && defaults.voices.length) {
				this.writeVoices(defaults.voices);
			}
		}

		// Push the profile (including the provider that was just stored) into the controls
		// before updateVisibility() rebuilds the model list and the voice editor.
		this.loadFormFromProfile();
		this.updateVisibility();
		this.status('');
	},

	// Also called directly when the audio format changes, which must not re-apply defaults
	updateVisibility() {
		let provider = this.controlValue('byok-provider', 'provider') || 'openai';
		let isPCM = this.controlValue('byok-format', 'format') === 'pcm';

		// OpenRouter is a separate entry in the menu but takes the OpenAI-shaped fields
		let openaiLike = provider === 'openai' || provider === 'openrouter';

		let show = (id, visible) => {
			let elem = document.getElementById(id);
			if (elem) elem.hidden = !visible;
		};
		// A grid row is a label and a control side by side, so both cells move together
		let showRow = (name, visible) => {
			for (let elem of document.querySelectorAll('.' + name)) elem.hidden = !visible;
		};
		showRow('byok-row-profilename', !!this.profile());
		showRow('byok-row-baseurl', provider !== 'custom' && provider !== 'cloudflare');
		showRow('byok-row-model', provider !== 'azure' && provider !== 'cloudflare');
		showRow('byok-row-format', openaiLike);
		showRow('byok-row-pcm', openaiLike && isPCM);
		showRow('byok-row-cfaccount', provider === 'cloudflare');
		show('byok-pcm-hint', openaiLike && isPCM);
		show('byok-custom-group', provider === 'custom');

		let baseLabel = document.getElementById('byok-baseurl-label');
		if (baseLabel) {
			document.l10n.setAttributes(baseLabel,
				provider === 'azure' ? 'byok-base-url-azure' : 'byok-base-url');
		}
		let loadButton = document.getElementById('byok-load-voices');
		if (loadButton) {
			loadButton.disabled = !['openai', 'openrouter', 'elevenlabs', 'speechify', 'xiaomi', 'cloudflare'].includes(provider);
		}
		let modelsButton = document.getElementById('byok-load-models');
		if (modelsButton) {
			modelsButton.disabled = ['azure', 'xiaomi', 'cloudflare', 'custom'].includes(provider);
		}
		this.resetModelList();
		this.updateVoicesView();
	},

	async loadVoices() {
		this.statusL10n('byok-msg-loading-voices');
		try {
			let voices = await Zotero.BYOKTTS.fetchRemoteVoices(this.profileCfg());
			if (!voices.length) {
				this.statusL10n('byok-msg-voices-none', null, true);
				return;
			}
			this.writeVoices(voices);
			this.statusL10n('byok-msg-voices-loaded', { count: voices.length });
		}
		catch (e) {
			Zotero.logError(e);
			this.statusL10n('byok-msg-voices-failed', { detail: await this._describe(e) }, true);
		}
	},

	tidyVoices() {
		let voices = this.readVoices();
		if (voices === null) {
			this.statusL10n('byok-msg-json-invalid', null, true);
			return;
		}
		this.writeVoices(voices);
		this.statusL10n('byok-msg-voices-configured', { count: voices.length });
	},

	/* --------------------------------------------------------------- test */

	async test() {
		let voices = Zotero.BYOKTTS.getVoices();
		if (!voices.length) {
			this.statusL10n('byok-msg-need-voice', null, true);
			return;
		}
		// Right-click on the button overrides any of these
		let wantedVoice = this.getPref('test.voice');
		let voice = voices.find(v => v.id === wantedVoice) || voices[0];
		let locale = this.getPref('test.locale') || voice.locales[0];
		let text = this.getPref('test.text') || Zotero.BYOKTTS.sampleTextFor(locale);

		this.statusL10n('byok-msg-requesting', { voice: voice.label });
		try {
			let blob = await Zotero.BYOKTTS.synthesize(text, voice, locale);
			if (!blob || !blob.size) {
				this.statusL10n('byok-msg-no-audio', null, true);
				return;
			}
			// Rebuild the blob in this window so createObjectURL/Audio accept it
			let buffer = await blob.arrayBuffer();
			let local = new Blob([buffer], { type: blob.type || 'audio/mpeg' });
			let url = URL.createObjectURL(local);
			let audio = new Audio(url);
			audio.onended = audio.onerror = () => URL.revokeObjectURL(url);
			await audio.play();
			this.statusL10n('byok-msg-playing', { kb: Math.round(blob.size / 1024), type: blob.type || 'audio', voice: voice.label });
		}
		catch (e) {
			Zotero.logError(e);
			this.statusL10n('byok-msg-test-failed', { detail: await this._describe(e) }, true);
		}
	},

	async clearCache() {
		try {
			await Zotero.BYOKTTS.clearAudioCache();
			this.statusL10n('byok-msg-cache-cleared');
		}
		catch (e) {
			Zotero.logError(e);
			this.statusL10n('byok-msg-cache-failed', { detail: await this._describe(e) }, true);
		}
	},

	showLastError() {
		let last = Zotero.BYOKTTS.lastError;
		if (last) this.status(last, true); else this.statusL10n('byok-msg-no-errors');
	},

	/* ----------------------------------------------------------- channel */

	async refreshChannel() {
		let elem = document.getElementById('byok-channel');
		let button = document.getElementById('byok-switch-channel');
		if (!elem) return;
		let { channel } = await Zotero.BYOKTTS.updateChannel();
		this._channel = channel;
		document.l10n.setAttributes(elem, 'byok-channel-line', { channel });
		if (button) {
			document.l10n.setAttributes(button,
				channel === 'dev' ? 'byok-channel-to-stable' : 'byok-channel-to-dev');
		}
	},

	/**
	 * Switching channels means installing the other build once — the update URL is fixed in the
	 * installed manifest, so there is nothing here to toggle. This opens the right download and
	 * says so, rather than offering a switch that could not work.
	 */
	async switchChannel() {
		let target = this._channel === 'dev' ? 'stable' : 'dev';
		const REPO = 'https://github.com/GeneralPawz/zotero-tts-byok/releases';
		let url = target === 'dev'
			? REPO
			: REPO + '/latest/download/read-aloud-byok.xpi';
		Zotero.launchURL(url);
		this.statusL10n('byok-channel-switching', { channel: target });
	},

	/* ------------------------------------------------------------ logging */

	async refreshLogPath() {
		let elem = document.getElementById('byok-log-path');
		if (!elem) return;
		document.l10n.setAttributes(elem, 'byok-log-path', { path: Zotero.BYOKTTS.Log.path });
	},

	/**
	 * Opening a file manager can take Windows several seconds, during which the button looks
	 * dead and gets pressed again — and every one of those presses opens another window. So the
	 * button reports that it is working and refuses to start a second one until the first is done.
	 */
	async openLogFolder() {
		if (this._openingFolder) return;
		this._openingFolder = true;
		let button = document.getElementById('byok-log-open');
		if (button) button.disabled = true;
		let Log = Zotero.BYOKTTS.Log;
		try {
			await this.statusL10n('byok-msg-log-opening');
			await Log.flush();
			// The folder is created here rather than only on the first write, so the button has
			// somewhere to go even when nothing has ever been logged
			await Log.ensureDir();
			let empty = !(await Log.size());
			// reveal() selects the file when there is one; otherwise just open the folder
			await Zotero.File.reveal(empty ? Log.dir : Log.path);
			if (empty) this.statusL10n('byok-msg-log-none-yet');
			else this.statusL10n('byok-msg-log-opened', { path: Log.dir });
		}
		catch (e) {
			Zotero.logError(e);
			this.statusL10n('byok-msg-folder-failed', { detail: e.message || String(e) }, true);
		}
		finally {
			this._openingFolder = false;
			if (button) button.disabled = false;
		}
	},

	async clearLog() {
		await Zotero.BYOKTTS.Log.clear();
		this.statusL10n('byok-msg-log-cleared');
	},

	async tailLog() {
		let Log = Zotero.BYOKTTS.Log;
		await Log.flush();
		// "file does not exist" is a true but useless answer when the real reason is that logging
		// was never switched on, or is on but has not been given anything to record yet
		if (!(await Log.size())) {
			this.statusL10n(Log.enabled() ? 'byok-msg-log-none-yet' : 'byok-msg-log-off', null, true);
			return;
		}
		try {
			let text = await Zotero.File.getContentsAsync(Log.path);
			let lines = String(text).trim().split('\n');
			if (!lines[0]) {
				this.statusL10n('byok-msg-log-empty', null, true);
				return;
			}
			this.status(await this.msg('byok-msg-log-tail', { path: Log.path, entries: lines.length })
				+ '\n\n' + lines.slice(-40).join('\n'));
		}
		catch (e) {
			this.statusL10n('byok-msg-log-unreadable', { detail: e.message || String(e) }, true);
		}
	},

	// Shared with the playback path, which records the same detail as lastError
	_describe(e) {
		return Zotero.BYOKTTS.describeError(e);
	}
};

// Reachable from inline handlers in pane.xhtml (see note at the top of this file)
if (typeof Zotero !== 'undefined' && Zotero.BYOKTTS) {
	Zotero.BYOKTTS.pane = Zotero_BYOK_TTS;
}
