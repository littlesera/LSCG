import { h } from "tsx-dom";
import { GuiSubscreen } from "./settingBase";
import { PhotoArtSettingsModel, PhotoBackend, SELF_LIMITS, SelfBust, SelfCraft, SelfLook, SelfPortrait } from "./Models/photoArt";
import { DomSettingsHost } from "./domSettingsHost";
import { Button, ButtonRow, CheckboxRow, Chip, ChipTone, Expando, KitContext, Notice, openDialog, SectionLabel, SelectRow, Tabs, TextRow } from "Dom/kit";
import { cleanOwnText, CONTENT_LEVEL_NAMES, ContentLevel } from "PhotoArt/describe";
import { BackendConfig, BACKENDS } from "PhotoArt/providers";
import { keepsLocal } from "PhotoArt/accountBlock";
import { backendConfig, backendDisabled, setBackendValue, setShareValue, shareConfig, storageFull } from "PhotoArt/localConfig";
import { accountVault, forgetSecrets, keyStatus, KeyItemState, KeyState, needsUnlock, setKeepLocal, saveSecrets, unlockSecrets } from "PhotoArt/secrets";
import { removeUpload, ShareConfig, uploadPhoto } from "PhotoArt/share";
import { s3Configured } from "PhotoArt/s3";
import { base64ToBlob } from "PhotoArt/providers";
import { photoPanel } from "PhotoArt/panel";
import { backendState, contentLimit } from "PhotoArt/backendStatus";
import { DEFAULT_PHOTO_PROMPT } from "PhotoArt/prompt";
import { DEFAULT_HANDOFF_STYLE } from "PhotoArt/quality";
import { PhotoArtModule } from "Modules/photo-art";
import { choosePhotoLevel, memberIdsOf, PHOTO_LEVEL_LABELS, PHOTO_LEVELS, photoLevelChosen, PhotoLevel } from "PhotoArt/permission";
import { PHOTO_ZONES, PhotoZone, ZONE_NOUN } from "PhotoArt/framing";
import { addBackend, backendList, makeMain, removeBackend, reorderBackends, unlisted } from "PhotoArt/backendList";

interface Field {
	key: Exclude<keyof BackendConfig, "limit" | "disabled">;
	label: string;
	description?: string;
	secret?: boolean;
	multiline?: boolean;
	maxLength?: number;
	/** [value, label] */
	options?: [string, string][];
	/** Folded away under "Advanced": the default suits most people. */
	advanced?: boolean;
	/** Shown only while it does something. */
	when?: (cfg: BackendConfig) => boolean;
}

const API_KEY: Field = {
	key: "key", label: "API key", secret: true,
	description: "Kept in this browser only. Other mods on this page could read it, so use a separate key with a spending limit.",
};
const MODEL: Field = { key: "model", label: "Model", advanced: true, description: "Model names change often. Empty uses the default." };

const PICTURE_STYLE: Field = {
	key: "pictureStyle", label: "Picture style", advanced: true, maxLength: 200,
	description: "The look to ask this service for, such as watercolour or photorealistic, instead of the one on the Prompt tab. Empty uses that one.",
};

const TIMEOUT: Field = { key: "timeout", label: "Wait up to (minutes)", advanced: true, description: "Before giving up on a picture, 60 at most. Default 3." };

const FIELDS: Record<PhotoBackend, Field[]> = {
	manual: [{
		key: "url", label: "Link to open",
		description: "Any page to take the photo to, such as an artist's commission page, or ChatGPT (the default), which also gets the prompt typed in.",
	}, {
		key: "prompt", label: "Prompt override", multiline: true, maxLength: 2000,
		description: "Optional, such as the words that start your own workflow. It replaces the shared prompt (Prompt tab) for manual hand-off. Left empty, the shared prompt is used if you've written one, and otherwise one is made from the photo.",
	}, { ...PICTURE_STYLE, advanced: false }],
	openai: [
		API_KEY,
		{
			key: "quality", label: "Quality", options: [["", "Automatic"], ["low", "Low"], ["medium", "Medium"], ["high", "High"]],
			description: "Higher costs more and takes longer.",
		},
		MODEL, { key: "size", label: "Image size", advanced: true, description: "For example 1024x1536." }, PICTURE_STYLE, TIMEOUT,
	],
	gemini: [API_KEY, MODEL, { key: "size", label: "Aspect ratio", advanced: true, description: "For example 9:16 or 1:1." }, PICTURE_STYLE, TIMEOUT],
	// Picking the model is the point of OpenRouter, so it isn't tucked away.
	openrouter: [API_KEY, { ...MODEL, advanced: false }, {
		key: "size", label: "Aspect ratio", advanced: true,
		description: "The shape of the picture, such as 2:3 (the default) or 9:16. It's what makes the model compose a new picture rather than redraw the reference in the reference's own shape. A model that doesn't have the ratio uses the nearest it does.",
	}, {
		key: "resolution", label: "Resolution", advanced: true, options: [["", "Model's default"], ["1K", "1K"], ["2K", "2K"], ["4K", "4K"]],
		description: "More pixels to draw detail in, such as the clothing, at a higher price and a longer wait. Not every model has every size.",
	}, PICTURE_STYLE, TIMEOUT],
	pixai: [
		{ ...API_KEY, description: `From your PixAI profile; needs a PixAI membership. ${API_KEY.description}` },
		{ key: "style", label: "Style preset", description: "A PixAI style name, such as semi-realistic (the default), or none." },
		{ ...MODEL, description: "A PixAI model version ID. Only Tsubaki.3, the default, can use the photo as a reference." },
		{ key: "size", label: "Aspect ratio", advanced: true, description: "For example 9:16, 3:5 or 2:3." },
		{ key: "negative", label: "Undesired content", advanced: true, multiline: true, maxLength: 4000, description: "What to keep out of the picture." },
		PICTURE_STYLE, TIMEOUT,
	],
	novelai: [
		{ ...API_KEY, label: "API token", description: `A persistent API token from your NovelAI account settings. ${API_KEY.description}` },
		{
			key: "mode", label: "How to use the photo", options: [["text", "Description only"], ["reference", "Character reference"], ["redraw", "Alter the photo"]],
			description: "Description only: the photo isn't sent. Character reference: it's also sent, for 5 more Anlas. Alter the photo: processes the photo itself, keeping its pose. A selfie with someone always uses the description only.",
		},
		{
			key: "angle", label: "Camera angle", when: cfg => cfg.mode !== "redraw",
			options: [["varied", "Varied"], ["three-quarter", "Three-quarter"], ["side", "Side"], ["above", "Above"], ["below", "Below"], ["behind", "Behind"], ["front", "Front"]],
			description: "Varied: a different angle each time, never from behind. Selfies have their own.",
		},
		{
			key: "size", label: "Picture size", options: [["normal", "Normal"], ["large", "Large"]],
			description: "Large gives more detail, and costs Anlas even on Opus.",
		},
		MODEL,
		{ key: "prompt", label: "Prompt tags", advanced: true, multiline: true, maxLength: 2000, description: "Used instead of the shared prompt. {{tags}}, {{scene}}, {{pose}}, {{attitude}}, {{pronouns}} and {{background}} are filled in. Empty uses the default." },
		{ key: "negative", label: "Undesired content", advanced: true, multiline: true, maxLength: 2000, description: "What to keep out of the picture. Empty uses the default." },
		{ key: "guidance", label: "Prompt guidance", advanced: true, description: "How closely to follow the prompt, up to 10. Lower is softer, higher sharper. Default 5." },
		{ key: "refStrength", label: "Reference strength", advanced: true, when: cfg => cfg.mode === "reference", description: "0 to 5. Higher stays closer to the character but copies more of its pose. Default 1.5." },
		{ key: "strength", label: "Alteration strength", advanced: true, when: cfg => cfg.mode === "redraw", description: "0.01 stays close to the photo, 0.99 changes it most. Default 0.45." },
		TIMEOUT,
	],
	custom: [
		{ key: "url", label: "URL", maxLength: 2000, description: "https, or http on localhost. The service must allow calls from this page." },
		API_KEY,
		{
			key: "body", label: "Body (JSON)", multiline: true, maxLength: 10000,
			description: "{{prompt}}, {{negative}} (what to keep out of the picture), {{image_base64}}, {{image_data_url}} and {{key}} are replaced. In a form body, {{image}} attaches the file.",
		},
		{
			key: "response", label: "Answer", options: [["json", "Image inside JSON"], ["binary", "The image itself"], ["none", "Nothing (send only)"]],
			description: "Send only suits something like a webhook.",
		},
		{ key: "path", label: "Image path", when: cfg => cfg.response === "json", description: "Where the image is in the JSON answer, e.g. data.0.b64_json" },
		{ key: "headers", label: "Headers (JSON)", advanced: true, multiline: true, maxLength: 4000, description: "{{key}} is replaced by the API key." },
		{ key: "bodyType", label: "Body type", advanced: true, options: [["json", "JSON"], ["form", "Form"]] },
		PICTURE_STYLE, TIMEOUT,
	],
	comfyui: [
		{ key: "url", label: "Server address", description: "Start ComfyUI with --enable-cors-header and this game's address." },
		{
			key: "workflow", label: "Workflow", multiline: true, maxLength: 200000,
			description: "Paste a workflow exported in API format, with {{prompt}}, {{image}} and {{seed}} where they go. Put {{negative}} in its negative prompt, so what should be left out is sent too.",
		},
		PICTURE_STYLE, TIMEOUT,
	],
};

/** A one-pixel picture, to test an upload with. */
const TEST_PICTURE = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/** Shrunk to fit in browser storage. */
async function smallJpeg(file: Blob): Promise<string> {
	const bitmap = await createImageBitmap(file);
	const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
	const canvas = document.createElement("canvas");
	canvas.width = Math.round(bitmap.width * scale);
	canvas.height = Math.round(bitmap.height * scale);
	canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
	return canvas.toDataURL("image/jpeg", 0.9);
}

/** Numbered steps, each a bold line, then what to do, and maybe something to copy. Left aligned and in the settings' own text size,
 *  where a Notice is big and centred and reads badly past a line or two. */
function Steps(steps: [string, string, HTMLElement?][]): HTMLElement {
	return <ol class="lscg-photo-steps">
		{steps.map(([title, text, extra]) => <li><strong>{title}</strong> <span>{text}</span>{extra ?? null}</li>)}
	</ol> as HTMLElement;
}

/** A short list of plain facts. */
function Facts(facts: string[]): HTMLElement {
	return <ul class="lscg-photo-facts">{facts.map(fact => <li>{fact}</li>)}</ul> as HTMLElement;
}

/** Text to copy, kept as it is (and wrapping where it must) with a button to copy it. */
function CodeBlock(text: string): HTMLElement {
	const note = <span class="lscg-photo-copied" role="status" /> as HTMLElement;
	return <div class="lscg-photo-code">
		<pre>{text}</pre>
		{Button("Copy", () => {
			navigator.clipboard.writeText(text).then(() => { note.textContent = "Copied."; }, () => { note.textContent = "Couldn't copy: select it and press Ctrl+C."; });
		})}
		{note}
	</div> as HTMLElement;
}

export class GuiPhotoArt extends GuiSubscreen {
	private _host = new DomSettingsHost("lscg-photolab-settings", this, () => this.build());

	get name(): string {
		return "Photolab";
	}

	get icon(): string {
		return "Assets/Female3DCG/ClothAccessory/Preview/Camera1.png";
	}

	get settings(): PhotoArtSettingsModel {
		return super.settings as PhotoArtSettingsModel;
	}

	/** The backends in use, main first: one folded row each, which opens to set it up, make it the main one or remove it. */
	private backendList(ctx: KitContext): HTMLElement {
		const s = this.settings;
		const rows = new Map<PhotoBackend, HTMLElement>((Object.keys(FIELDS) as PhotoBackend[]).map(id => [id, Expando(ctx, {
			summary: () => {
				const state = backendState(id, s);
				return `${BACKENDS[id].label}${state.main ? " (main)" : ""}${state.off ? " - off" : state.setUp ? "" : " - not set up yet"}`;
			},
			content: [
				CheckboxRow(ctx, {
					label: "Send to this backend",
					description: "Turn off to keep its settings but send nothing to it.",
					get: () => !backendDisabled(id), set: v => { setBackendValue(id, "disabled", v ? undefined : true); ctx.changed(); },
				}),
				...this.backendRows(ctx, id),
				...this.tryRows(ctx, id),
				ButtonRow(ctx, {
					label: "Main backend", buttonLabel: "Make main", hidden: () => backendList(s)[0] === id,
					description: "Put first in the list.",
					onClick: () => { makeMain(s, id); ctx.changed(); },
				}),
				ButtonRow(ctx, {
					label: "Remove from the list", buttonLabel: "Remove", danger: true, hidden: () => backendList(s).length < 2,
					description: "Its settings are kept, in case you add it again.",
					onClick: () => { removeBackend(s, id); ctx.changed(); },
				}),
			],
		})]));
		const list = <div class="lscg-photo-backends" /> as HTMLElement;
		// Put in order by dragging a row by its handle, or with the handle's up and down keys. The first is the main one, and renderings
		// sit in the strip in this order.
		const move = (id: PhotoBackend, to: number) => {
			const order = backendList(s).filter(other => other !== id);
			order.splice(Math.max(0, Math.min(order.length, to)), 0, id);
			reorderBackends(s, order);
			ctx.changed();
		};
		let dragging: PhotoBackend | undefined;
		const clearMarks = () => list.querySelectorAll(".lscg-photo-drop-before, .lscg-photo-drop-end").forEach(el => el.classList.remove("lscg-photo-drop-before", "lscg-photo-drop-end"));
		/** The row the dragged one would go before: the first below the pointer, or none to go last. */
		const rowBefore = (y: number) => Array.from(list.children).find(row => {
			const box = row.getBoundingClientRect();
			return y < box.top + box.height / 2;
		}) as HTMLElement | undefined;
		rows.forEach((row, id) => {
			const handle = <button type="button" class="lscg-photo-grip" aria-label={`Move ${BACKENDS[id].label} in the order`}
				title="Drag to put in order, or use the up and down keys" /> as HTMLButtonElement;
			// The row is only draggable from its handle, so text in its settings can still be selected.
			handle.addEventListener("mousedown", () => { row.draggable = true; });
			handle.addEventListener("mouseup", () => { row.draggable = false; });
			handle.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); }); // it's in the row's summary: it shouldn't fold it
			handle.addEventListener("keydown", e => {
				const at = backendList(s).indexOf(id);
				if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
				e.preventDefault();
				e.stopPropagation();
				move(id, at + (e.key === "ArrowUp" ? -1 : 1));
				handle.focus();
			});
			row.addEventListener("dragstart", e => {
				dragging = id;
				row.classList.add("lscg-photo-dragging");
				if (e.dataTransfer) { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", id); }
			});
			row.addEventListener("dragend", () => {
				dragging = undefined;
				row.draggable = false;
				row.classList.remove("lscg-photo-dragging");
				clearMarks();
			});
			row.querySelector("summary")?.prepend(handle);
		});
		list.addEventListener("dragover", e => {
			if (!dragging) return;
			e.preventDefault();
			if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
			clearMarks();
			const before = rowBefore(e.clientY);
			(before ?? list).classList.add(before ? "lscg-photo-drop-before" : "lscg-photo-drop-end");
		});
		list.addEventListener("drop", e => {
			if (!dragging) return;
			e.preventDefault();
			const id = dragging;
			const before = rowBefore(e.clientY);
			clearMarks();
			const order = backendList(s).filter(other => other !== id);
			const target = before ? Array.from(rows).find(([, row]) => row === before)?.[0] : undefined;
			order.splice(target ? order.indexOf(target) : order.length, 0, id);
			reorderBackends(s, order);
			ctx.changed();
		});
		ctx.watch(() => {
			const wanted = backendList(s).map(id => rows.get(id)).filter((row): row is HTMLElement => !!row);
			// Only moved when the order changes, so a row that's being used keeps its focus.
			if (wanted.length !== list.children.length || wanted.some((row, i) => list.children[i] !== row)) list.replaceChildren(...wanted);
		});
		return list;
	}

	/** Trying a backend out, each in a popup: a selfie sent to it, and the prompt it would be sent, which sends nothing. */
	private tryRows(ctx: KitContext, backend: PhotoBackend): HTMLElement[] {
		const module = () => this.module as PhotoArtModule;
		const label = BACKENDS[backend].label;
		return [
			ButtonRow(ctx, {
				label: "Test with a selfie", buttonLabel: "Test…", hidden: () => !BACKENDS[backend].generate,
				description: `Sends a photo of you to ${label}. Costs the same as a real one.`,
				onClick: button => openDialog(button, ctx, `Test ${label}`, () => {
					const status = Notice("");
					status.setAttribute("role", "status");
					const send = Button("Send a selfie", () => {
						send.disabled = true;
						status.textContent = "Sending…";
						module().TestSelfie(backend).then(image => {
							status.textContent = image ? "It worked. The picture is in the photo flyout." : "Sent.";
							if (image) photoPanel.add(image, "Test picture");
						}, (error: Error) => {
							status.textContent = error.message;
						}).finally(() => { send.disabled = false; });
					}, { class: "lscg-kit-dialog-button" });
					return [Notice(`Sends a photo of you to ${label}, as a real one would be sent. It costs the same.`), send, status];
				}),
			}),
			ButtonRow(ctx, {
				label: "Preview the prompt", buttonLabel: "Preview…",
				description: `Shows what a selfie of you would send to ${label}, and sends nothing. Free, and needs no camera. Includes the negative prompt and the described details, to check them against how you look.`,
				onClick: button => openDialog(button, ctx, `Prompt for ${label}`, () => {
					const box = <textarea readOnly rows={22} style="width:100%;font-family:monospace;font-size:0.85em" /> as HTMLTextAreaElement;
					const show = (zone: PhotoZone) => { box.value = module().PreviewPrompt(zone, backend); };
					show("body");
					const zones = <select aria-label="Which photo">
						{PHOTO_ZONES.map(zone => <option value={zone}>{`A ${ZONE_NOUN[zone]}`}</option>)}
					</select> as HTMLSelectElement;
					zones.addEventListener("change", () => show(zones.value as PhotoZone));
					const copied = Notice("");
					return [zones, box, Button("Copy", () => {
						navigator.clipboard.writeText(box.value).then(
							() => { copied.textContent = "Copied."; },
							() => { box.select(); copied.textContent = "Couldn't copy: it's selected, press Ctrl+C."; });
					}, { class: "lscg-kit-dialog-button" }), copied];
				}),
			}),
		];
	}

	private backendRows(ctx: KitContext, backend: PhotoBackend): HTMLElement[] {
		const hidden = () => false; // the list has only the ones in use
		const row = (field: Field) => {
			const fallback = BACKENDS[backend].defaults[field.key];
			const props = {
				label: field.label, description: field.description,
				hidden: () => hidden() || !(field.when?.(backendConfig(backend)) ?? true),
				get: () => backendConfig(backend)[field.key] ?? "",
				// A default isn't stored, so improvements to it still reach you.
				set: (v: string) => setBackendValue(backend, field.key, (v === fallback ? "" : v) as never),
			};
			return field.options
				? SelectRow(ctx, { ...props, options: field.options.map(([value, label]) => ({ value, label })) })
				: TextRow(ctx, { ...props, secret: field.secret, multiline: field.multiline, maxLength: field.maxLength });
		};
		const rows: HTMLElement[] = FIELDS[backend].filter(f => !f.advanced).map(row);
		const advanced: HTMLElement[] = FIELDS[backend].filter(f => f.advanced).map(row);
		if (backend === "manual") advanced.push(...this.handOffRows(ctx, hidden));
		if (backend === "novelai")
			advanced.push(...this.styleRows(ctx, () => hidden() || backendConfig("novelai").mode !== "reference"));

		const levels = [ContentLevel.Clothed, ContentLevel.Restrained, ContentLevel.Exposed].filter(l => l <= BACKENDS[backend].maxLimit);
		rows.push(SelectRow(ctx, {
			label: "Send up to", hidden,
			description: "Photos more explicit than this are not sent here. Judged from clothing slots, so check the preview."
				+ (backend === "openai" ? " OpenAI may refuse exposed photos, and sends that fail are on you." : ""),
			options: levels.map(l => ({ value: String(l), label: CONTENT_LEVEL_NAMES[l] })),
			get: () => String(contentLimit(backend)),
			set: v => setBackendValue(backend, "limit", Number(v)),
		}));

		if (advanced.length) {
			const section = Expando(ctx, { summary: () => "Advanced", content: advanced });
			ctx.watch(() => { section.hidden = hidden(); });
			rows.push(section);
		}
		return rows;
	}

	private styleRows(ctx: KitContext, hidden: () => boolean): HTMLElement[] {
		const set = (url: string) => {
			setBackendValue("novelai", "styleImage", url);
			ctx.refresh();
		};
		return [
			ButtonRow(ctx, {
				label: "Style example", hidden, buttonLabel: "Choose picture",
				description: "A picture whose look you want, such as a favourite from ChatGPT. 5 more Anlas each. Kept in this browser.",
				onClick: () => {
					const input = document.createElement("input");
					input.type = "file";
					input.accept = "image/*";
					input.onchange = () => {
						const file = input.files?.[0];
						if (file) void smallJpeg(file).then(set);
					};
					input.click();
				},
			}),
			ButtonRow(ctx, {
				label: "Style example is set", buttonLabel: "Remove",
				hidden: () => hidden() || !backendConfig("novelai").styleImage,
				onClick: () => set(""),
			}),
		];
	}

	/** Where the keys stand: kept in this browser only, locked with the account, changed since they were locked, and so on. The
	 *  full card lists each part (each backend, and sharing); the short one is a line for the tabs where keys are typed. */
	private keysCard(ctx: KitContext, full: boolean): HTMLElement {
		const SUMMARY: Record<KeyState, [string, ChipTone, string, string]> = {
			empty: ["No keys yet", "muted", "Nothing to keep yet. Keys you enter on the Backend and Sharing tabs show up here.", ""],
			local: ["Only in this browser", "info", "Nothing of Photolab's setup goes with your account, so a new browser or a private window starts empty.", ""],
			unsaved: ["Not saved to your account", "warn", "Your keys are in this browser only. Lock them with a passphrase (General tab) to have them in other browsers too.", "Keys are only in this browser."],
			locked: ["Locked", "warn", "A locked copy is saved with your account, and this browser has none of its own. Enter your passphrase and press Unlock to use them here.", "Keys are locked: unlock them on the General tab."],
			saved: ["Saved and up to date", "ok", "What's in this browser matches the locked copy saved with your account.", ""],
			changed: ["Changes not saved", "warn", "What's in this browser differs from the locked copy saved with your account. Another browser would get the old copy until you save again.", "Keys changed since they were locked: save them on the General tab."],
		};
		const ITEM: Record<KeyItemState, [string, ChipTone, string]> = {
			here: ["In this browser", "info", "Kept in this browser by your choice"],
			unsaved: ["Not saved", "warn", "Not in the locked copy yet"],
			saved: ["Saved", "ok", "The same as the locked copy"],
			changed: ["Changed", "warn", "Different from the locked copy"],
			missing: ["Only in saved copy", "muted", "Taken away here since it was locked: it's still in the locked copy, and in other browsers"],
		};
		const card = <div class={`lscg-photo-keys${full ? "" : " lscg-photo-keys-short"}`} role="status" /> as HTMLElement;
		ctx.watch(() => {
			const { state, items, savedAt } = keyStatus();
			const [title, tone, long, short] = SUMMARY[state];
			// What can't be kept shows on every tab where something is typed, ahead of where the keys stand.
			const noRoom = storageFull();
			const hide = !full && !short && !noRoom;
			card.hidden = hide;
			if (hide) return card.replaceChildren();
			const when = savedAt && state !== "unsaved" && state !== "local" && state !== "empty" ? ` Locked copy made ${new Date(savedAt).toLocaleDateString()}.` : "";
			card.replaceChildren(
				...(noRoom ? [<div class="lscg-photo-keys-head">{Chip("Browser storage is full", { tone: "blocked" })}<span>Changes to keys and settings here can't be kept, and are lost on reload. Free some space (other mods' data, or sites you don't use), then enter them again.</span></div> as HTMLElement] : []),
				...(!full && !short ? [] : [<div class="lscg-photo-keys-head">{Chip(title, { tone })}<span>{full ? long + when : short}</span></div> as HTMLElement]),
				...(full && items.length ? [<ul class="lscg-photo-keys-items">
					{items.map(item => <li>{item.name}{Chip(ITEM[item.state][0], { tone: ITEM[item.state][1], tooltip: ITEM[item.state][2] })}</li>)}
				</ul> as HTMLElement] : []),
			);
		});
		return card;
	}

	/** Everything Photolab keeps in this browser (API keys, endpoints, workflows, the sharing keys), locked with a passphrase and kept
	 *  with the account, so a new browser, or a private window that forgets it each time, can have it back. The passphrase is only
	 *  ever typed here, and not kept. */
	private vaultRows(ctx: KitContext): HTMLElement[] {
		let phrase = "";
		let again = "";
		const note = Notice("");
		note.setAttribute("role", "status");
		const say = (text: string) => { note.textContent = text; };
		const done = (text: string) => { phrase = ""; again = ""; changing = false; say(text); ctx.refresh(); };
		const synced = () => !keepsLocal();
		// Everything below is only for keeping a copy with the account.
		ctx.watch(() => { note.hidden = !synced(); });
		const unless = (element: HTMLElement) => { ctx.watch(() => { element.hidden = !synced(); }); return element; };
		// Once they're saved and up to date there's nothing to do, unless the passphrase is to change.
		let changing = false;
		const state = () => keyStatus().state;
		const typing = () => synced() && (state() === "locked" || state() === "unsaved" || state() === "changed" || (state() === "saved" && changing));
		return [
			this.keysCard(ctx, true),
			CheckboxRow(ctx, {
				label: "Keep everything in this browser only",
				description: "Nothing of Photolab's setup goes with your account, not even the bucket name or public address, and no locked copy of your keys is kept. Turning it on brings what the account holds into this browser and removes it from the account (the locked copy is deleted). You enter your setup again in each new browser.",
				get: () => keepsLocal(), set: v => setKeepLocal(v),
			}),
			unless(SectionLabel("Keep my keys with my account", "Lock a copy of your keys with a passphrase, to have them in another browser or a private window by typing it.")),
			unless(Expando(ctx, { summary: () => "How this works", content: [Facts([
				"Your keys, endpoints and workflows stay in this browser. Only a locked copy goes with your account.",
				"The server only gets the locked copy. Anyone who got it could guess at the passphrase, so make it long: a few words.",
				"The passphrase can't be recovered. If you lose it, enter your keys again and set a new one.",
			])] })),
			TextRow(ctx, {
				label: "Passphrase", secret: true, hidden: () => !typing(), get: () => phrase, set: v => { phrase = v; },
				description: "At least 10 characters.",
			}),
			TextRow(ctx, {
				label: "Repeat passphrase", secret: true, hidden: () => !typing() || needsUnlock(), get: () => again, set: v => { again = v; },
			}),
			ButtonRow(ctx, {
				label: "Unlock the saved keys", buttonLabel: "Unlock", hidden: () => !typing() || !accountVault(),
				description: "Opens what's saved with your account into this browser, over what's here. It also undoes changes you haven't saved.",
				onClick: button => {
					button.disabled = true;
					say("Unlocking…");
					void unlockSecrets(phrase).then(() => done("Unlocked: your keys and settings are back in this browser."), (error: Error) => say(error.message))
						.finally(() => { button.disabled = false; });
				},
			}),
			ButtonRow(ctx, {
				label: "Lock and save my keys", buttonLabel: "Save", hidden: () => !typing() || needsUnlock() || state() === "empty",
				description: "Locks everything saved in this browser with this passphrase, and keeps it with your account, replacing any earlier copy. Press it again after changing a key or the passphrase.",
				onClick: button => {
					if (phrase !== again) return say("The two passphrases are different.");
					button.disabled = true;
					say("Locking…");
					void saveSecrets(phrase).then(() => done("Saved: your keys and settings are with your account, locked. Remember the passphrase."), (error: Error) => say(error.message))
						.finally(() => { button.disabled = false; });
				},
			}),
			ButtonRow(ctx, {
				label: "Change the passphrase", buttonLabel: "Change…", hidden: () => !synced() || state() !== "saved" || changing,
				description: "Locks the keys again with a new passphrase, replacing the saved copy.",
				onClick: () => { changing = true; ctx.refresh(); },
			}),
			ButtonRow(ctx, {
				label: "Remove the saved copy from my account", buttonLabel: "Remove", hidden: () => !synced() || !accountVault(),
				description: "Deletes the locked copy. What's in this browser stays.",
				onClick: () => { forgetSecrets(); done("Removed from your account."); },
			}),
			note,
		];
	}

	/** Where photos are uploaded to be shared, and read back from. All of it stays in this browser. */
	private shareRows(ctx: KitContext): HTMLElement[] {
		type TextKey = "account" | "endpoint" | "region" | "bucket" | "accessKey" | "secretKey" | "publicBase" | "prefix"
			| "url" | "field" | "key" | "headers" | "path" | "publicUrl" | "historyUrl" | "historyPath";
		const host = () => shareConfig().host ?? "r2";
		const custom = () => host() === "custom";
		const text = (key: TextKey, label: string, description: string,
			extra: { secret?: boolean; multiline?: boolean; hidden?: () => boolean; maxLength?: number } = {}) => TextRow(ctx, {
			label, description, hidden: extra.hidden, secret: extra.secret, multiline: extra.multiline, maxLength: extra.maxLength ?? 2000,
			get: () => shareConfig()[key] ?? "", set: v => setShareValue(key, v),
		});
		const choice = <K extends "host" | "method" | "answer" | "format">(key: K, label: string, options: [string, string][], hidden?: () => boolean) => SelectRow(ctx, {
			label, hidden, options: options.map(([value, text]) => ({ value, label: text })),
			get: () => String(shareConfig()[key] ?? ""), set: v => setShareValue(key, v as ShareConfig[K]),
		});
		const posting = () => shareConfig().method !== "PUT";
		const keysAdvice = "Use a key that can only reach this bucket: it's kept in this browser, where other mods on this page could read it.";

		// What to set up on the host's side, which no setting here can do for you: short steps, and the policy to copy.
		const origin = typeof location === "undefined" ? "" : location.origin;
		const policy = JSON.stringify([{ AllowedOrigins: [origin], AllowedMethods: ["GET", "PUT", "DELETE", "HEAD"], AllowedHeaders: ["*"], ExposeHeaders: ["x-amz-meta-lscg"] }], null, 2);
		const body = <div class="lscg-photo-help" /> as HTMLElement;
		const setup = Expando(ctx, { summary: () => host() === "r2" ? "How to set up Cloudflare R2" : "How to set up the bucket", content: [body], open: !s3Configured(shareConfig()) });
		ctx.watch(() => {
			setup.hidden = custom();
			body.replaceChildren(host() === "r2" ? Steps([
				["Make a bucket, and make its files public.", "Connect a domain you own (best), or turn on the bucket's r2.dev address to try it out. r2.dev is rate limited."],
				["Let this page upload.", "In the bucket's Settings, under CORS Policy, add this. DELETE only clears away the test upload, and HEAD with ExposeHeaders lets the history read each photo's details.", CodeBlock(policy)],
				["Make an API token.", "Under R2 > Manage API tokens, choose Create Account API token (a User API token works too, but stops working if you leave the account). Give it Object Read & Write, for this bucket only. Then paste its Access Key ID and Secret Access Key below, not the Token value."],
			]) : Steps([
				["Make a bucket whose files anyone can read.", "Its public address goes in the Public address row below."],
				["Let this page upload and list.", `The bucket must allow cross-origin GET, PUT, DELETE and HEAD from ${origin}, with any headers, and expose the x-amz-meta-lscg header. Add this CORS rule:`, CodeBlock(policy)],
				["Make a key for the bucket.", "It needs to write, list and delete files in this bucket. Paste it below with the service's S3 endpoint and region."],
			]));
		});

		// A new browser has the account's setup but not the keys.
		const missing = Notice("");
		ctx.watch(() => {
			const cfg = shareConfig();
			const lacking = cfg.host !== "custom" && !!cfg.bucket && !(cfg.accessKey && cfg.secretKey);
			missing.hidden = !lacking;
			missing.textContent = !lacking ? ""
				: accountVault() ? "Your keys are saved with your account, locked. Enter your passphrase on the General tab and press Unlock to use them here."
					: "This browser has no access key saved for this bucket. Enter the key below to upload from here.";
		});

		// What the test found: a badge, and a line under it.
		const result = <div class="lscg-photo-result" role="status" hidden /> as HTMLElement;
		const show = (tone: ChipTone, text: string, title?: string, link?: string) => {
			result.hidden = false;
			result.replaceChildren(
				...(title ? [Chip(title, { tone })] : []),
				<span>{text}</span> as HTMLElement,
				...(link ? [<a href={link} target="_blank" rel="noreferrer noopener">{link}</a> as HTMLElement] : []),
			);
		};
		const removed = (done: boolean) => done ? "The test file was removed from the bucket again." : "The test file stays on your host: it can't be removed from here.";
		const advanced = [
			text("prefix", "Folder", "A folder in the bucket to keep the photos in, e.g. photos. Empty uses the top.", { hidden: custom }),
			CheckboxRow(ctx, {
				label: "Read the history from the bucket", hidden: custom,
				description: "Lists the bucket's photos for the History button. A file's name says who is in it; the kind of photo, the room and the rest are read from the file itself (the CORS policy needs to expose x-amz-meta-lscg), and are found for the newest 60.",
				get: () => shareConfig().history ?? true, set: v => setShareValue("history", v),
			}),
			text("headers", "Headers (JSON)", "{{key}} is replaced by the key, and a header that uses it is left out while there is none. {{name}}, {{title}}, {{subjects}}, {{type}}, {{room}} and {{date}} work here and in the address.", { multiline: true, maxLength: 4000, hidden: () => !custom() }),
			choice("format", "Upload as", [["jpeg", "JPEG (small, shows everywhere)"], ["webp", "WebP (smaller)"], ["png", "PNG (as taken, large)"]]),
			SelectRow(ctx, {
				label: "Upload up to",
				description: "Photos more explicit than this are not uploaded. Anyone with a link can see the picture, so be careful with \"exposed\". Judged from clothing slots.",
				options: [ContentLevel.Clothed, ContentLevel.Restrained, ContentLevel.Exposed].map(l => ({ value: String(l), label: CONTENT_LEVEL_NAMES[l] })),
				get: () => String(shareConfig().limit ?? ContentLevel.Restrained), set: v => setShareValue("limit", Number(v)),
			}),
			CheckboxRow(ctx, {
				label: "Label uploads",
				description: "Sends who is in the photo, what kind it is, the room's name and the date with it, to find it by in the history. In a bucket the names are short, like fake-sera_k3f9a2xq7m.jpg, with the kind of photo and the rest kept inside the file's details; for a form upload, the fields title, subjects, type, room, date, ref and meta (all of them as JSON).",
				get: () => shareConfig().labels ?? true, set: v => setShareValue("labels", v),
			}),
			text("historyUrl", "History address", "Read with GET, with the same headers, to list the photos uploaded before. It answers with a list of links, or of objects with a url and any of title, subjects, type, room and date. Empty means no history.", { hidden: () => !custom() }),
			text("historyPath", "History list path", "Where the list is in the answer, e.g. data.photos. Empty if the answer is the list itself.", { hidden: () => !custom() || !shareConfig().historyUrl }),
		];
		return [
			SectionLabel("Share photos", "Uploads a photo to a web host you choose, then posts the link in chat, where the game shows the picture."),
			Expando(ctx, { summary: () => "What gets shared, and where it's kept", content: [Facts([
				"Anyone with a photo's link can see it, and it stays there until you remove it from your host.",
				"Once a host is set up, each photo and rendering is uploaded as it comes, within the upload limit. Share and Send in the photo flyout post the link.",
				"The bucket, public address and options go with your account (unless you keep everything in this browser only, on the General tab).",
				"The access keys, an S3 endpoint and a custom host stay in this browser. In a new browser, enter them again or unlock them on the General tab.",
			])] }),
			this.keysCard(ctx, false),
			choice("host", "Host", [["r2", "Cloudflare R2"], ["s3", "Other S3-style bucket (AWS, Backblaze, MinIO…)"], ["custom", "Custom (my own server, or a Worker)"]]),
			setup,
			missing,
			text("account", "Account ID", "Shown on the right of the R2 page in the Cloudflare dashboard.", { hidden: () => host() !== "r2" }),
			text("endpoint", "Endpoint", "The service's S3 address, e.g. https://s3.us-west-004.backblazeb2.com", { hidden: () => host() !== "s3" }),
			text("region", "Region", "What requests are signed for, e.g. us-west-004. Default us-east-1.", { hidden: () => host() !== "s3" }),
			text("bucket", "Bucket", "The bucket's name.", { hidden: custom }),
			text("accessKey", "Access key ID", keysAdvice, { hidden: custom }),
			text("secretKey", "Secret access key", keysAdvice, { secret: true, hidden: custom }),
			text("publicBase", "Public address", "Where the bucket's files can be seen, with no file name: a domain connected to the bucket, e.g. https://pics.example.com", { hidden: custom }),
			text("url", "Upload address", "https, or http on localhost. {{name}} is replaced by the file's name. The host must allow calls from this page (CORS) and give back a link.", { hidden: () => !custom() }),
			choice("method", "Send as", [["POST", "A form, with the file in it"], ["PUT", "The file itself, to the address"]], () => !custom()),
			text("field", "Form field", "The name of the field the file is in. Default file.", { hidden: () => !custom() || !posting() }),
			text("key", "Key", "Sent in the headers (Authorization: Bearer by default). Kept in this browser only; other mods on this page could read it, so use a key that can only upload.", { secret: true, hidden: () => !custom() }),
			choice("answer", "The link is", [["json", "In the JSON answer"], ["text", "The whole answer"], ["template", "Built from the file name"]], () => !custom()),
			text("path", "Link path", "Where the link is in the JSON answer, e.g. url or data.link", { hidden: () => !custom() || (shareConfig().answer ?? "json") !== "json" }),
			text("publicUrl", "Link address", "The link to the picture, e.g. https://pics.example.com/{{name}}", { hidden: () => !custom() || shareConfig().answer !== "template" }),
			Expando(ctx, { summary: () => "Advanced", content: advanced }),
			ButtonRow(ctx, {
				label: "Test the upload", buttonLabel: "Test",
				description: "Uploads a one-pixel picture, and takes it off the bucket again when it can.",
				onClick: button => {
					button.disabled = true;
					show("info", "Uploading…");
					const cfg = shareConfig();
					void (async () => {
						let link: string;
						try {
							link = await uploadPhoto(base64ToBlob(TEST_PICTURE), cfg, { title: "Photolab test", subjects: [], type: "test", room: "", date: Date.now() });
						} catch (error) {
							return show("blocked", (error as Error).message, "Upload failed");
						}
						// Cleaned up where the host allows it: a bucket, if its key and CORS policy let it delete.
						try {
							show("ok", removed(await removeUpload(link, cfg)), "Upload works", link);
						} catch (error) {
							show("ok", `The test file is still in the bucket (${(error as Error).message}). To have it removed each time, let the key delete files, and add DELETE to the CORS policy.`, "Upload works", link);
						}
					})().finally(() => { button.disabled = false; });
				},
			}),
			result,
		];
	}

	private handOffRows(ctx: KitContext, hidden: () => boolean): HTMLElement[] {
		const s = this.settings;
		return [
			CheckboxRow(ctx, {
				label: "Preserve character design", hidden,
				description: "Ask for the same identity, outfit and details. This and the next two shape the prompt made for you, so only apply while you haven't written one.",
				get: () => s.keepDesign ?? true, set: v => s.keepDesign = v,
			}),
			CheckboxRow(ctx, {
				label: "Preserve background", hidden, description: "Treat the room as part of the scene.",
				get: () => s.keepBackground ?? true, set: v => s.keepBackground = v,
			}),
			CheckboxRow(ctx, {
				label: "Creative composition", hidden, description: "Allow a better pose, framing, perspective and lighting.",
				get: () => s.creative ?? true, set: v => s.creative = v,
			}),
			CheckboxRow(ctx, {
				label: "Fill in the ChatGPT message", hidden,
				description: "Puts the prompt in the link, so it's already typed when ChatGPT opens. Turn off if ChatGPT sends it before you've pasted the photo.",
				get: () => s.fillChat ?? true, set: v => s.fillChat = v,
			}),
		];
	}

	private build(): Node {
		const s = this.settings;
		const ctx = new KitContext();
		const deleted = Notice("");
		// Where the keys stand, in a line, on the tabs where they're typed.
		const keysLine = () => this.keysCard(ctx, false);
		deleted.setAttribute("role", "status");
		const experimental = Chip("Experimental", { tooltip: "Still being tried out: it may change, or not work well with every service." });
		experimental.classList.add("lscg-kit-chip-end");
		return Tabs([
			{
				label: "General",
				render: () => [
					CheckboxRow(ctx, {
						label: "Enable external image processing", description: "After Take Photo, offer to send the picture out to be processed. Choose where it goes on the Backend tab.",
						inline: [experimental],
						get:() => s.enabled ?? false, set: v => s.enabled = v,
						disabled: () => !Player.LSCG.GlobalModule.enabled,
					}),
					SelectRow(ctx, {
						label: "Who can send images of me",
						description: "Who may send a photo of you to an outside service, such as an AI image generator, or to a person, who may make an adult picture from it. "
							+ "Same levels as remote access; BC's item permission is needed too. For friends, the photographer's game asks yours, which checks your friend list without sharing it; "
							+ "a photographer on an older LSCG lets in only your owner, lovers and whitelist. Applies even with processing off.",
						options: PHOTO_LEVELS.map(level => ({ value: level, label: PHOTO_LEVEL_LABELS[level] })),
						get: () => photoLevelChosen(s), set: v => choosePhotoLevel(s, v as PhotoLevel),
					}),
					TextRow(ctx, {
						label: "Photolab allowed members", placeholder: "Member numbers, comma separated", maxLength: 500,
						description: "These members may send images of you whatever the level says, even Nobody, and without item permission.",
						get: () => s.allowMembers ?? "", set: v => { const ids = memberIdsOf(v); s.allowMembers = ids.length ? ids.join(", ") : undefined; },
					}),
					TextRow(ctx, {
						label: "Photolab blocked members", placeholder: "Member numbers, comma separated", maxLength: 500,
						description: "These members may never send images of you, your owner included, whatever else says they could. A photographer on an older LSCG doesn't know this list.",
						get: () => s.blockMembers ?? "", set: v => { const ids = memberIdsOf(v); s.blockMembers = ids.length ? ids.join(", ") : undefined; },
					}),
					CheckboxRow(ctx, {
						label: "Take photos quietly",
						description: "Every photo, selfie and selfie with someone is taken without a word in the room. Only the one you photograph is told, with a flash and a private message. Doesn't change who may send photos of them.",
						get: () => s.quiet ?? false, set: v => s.quiet = v,
					}),
					CheckboxRow(ctx, {
						label: "Keep my photos after I log out",
						description: "Saves the last 10 photos in this browser, so they're there when you log back in; open them with /lscg photos. Stays on this computer and goes nowhere.",
						get: () => s.keepPhotos ?? true, set: v => {
							s.keepPhotos = v;
							if (!v) void photoPanel.deleteSaved(); // off means none are kept
							(this.module as PhotoArtModule).applyKeepPhotos();
						},
					}),
					ButtonRow(ctx, {
						label: "Delete saved photos", buttonLabel: "Delete",
						description: "Removes every photo kept in this browser, and the ones showing now.",
						onClick: button => {
							button.disabled = true;
							void photoPanel.deleteSaved().then(() => { deleted.textContent = "Saved photos deleted."; }, () => { deleted.textContent = "Couldn't delete them."; })
								.finally(() => { button.disabled = false; });
						},
					}),
					deleted,
					...this.vaultRows(ctx),
					CheckboxRow(ctx, {
						label: "Ask before sending", description: "Show each photo with a Send button first. NovelAI always asks, as its rules require.",
						get: () => s.confirm ?? true, set: v => s.confirm = v,
					}),
					SectionLabel("Before you send", "A sent photo goes to a third party. Many image services refuse adult content and may act "
						+ "against accounts that keep submitting it. API use is billed to you, separately from any chat subscription."),
				],
			},
			{
				label: "My character",
				render: () => this.selfRows(ctx),
			},
			{
				label: "Backend",
				render: () => [
					keysLine(),
					SectionLabel("Backends", "Each photo is offered to every backend in this list, one after another, and each keeps its own limit. "
						+ "Open one to set it up, test it with a selfie, or preview its prompt. Drag a backend by its handle (or use its up and down keys) to put them in order: renderings sit in the strip in this order, whichever comes back first."),
					this.backendList(ctx),
					ButtonRow(ctx, {
						label: "Add a backend", buttonLabel: "Add…", disabled: () => !unlisted(s).length,
						onClick: button => openDialog(button, ctx, "Add a backend", dialog => unlisted(s).map(id => {
							const add: HTMLElement = Button(BACKENDS[id].label, () => {
								addBackend(s, id);
								dialog.changed();
								add.closest("dialog")?.close();
							});
							return add;
						})),
					}),
			],
			},
			{
				label: "Sharing",
				render: () => this.shareRows(ctx),
			},
			{
				label: "Prompt",
				render: () => [
					TextRow(ctx, {
						label: "Picture style", maxLength: 200,
						description: "The look asked for, such as watercolour or anime. Goes into the written prompts, and into your own where you put {{style}}. A service can ask for its own instead (its Backend tab, Advanced). NovelAI's look is set by its Prompt tags instead.",
						get: () => s.handOffStyle || DEFAULT_HANDOFF_STYLE, set: v => s.handOffStyle = v,
					}),
					TextRow(ctx, {
						label: "Shared prompt", multiline: true, maxLength: 2000,
						description: "Sent with the photo to every service, except NovelAI, which has its own Prompt tags (Backend tab, Advanced). {{description}}, {{tags}}, {{pose}}, {{attitude}}, {{pronouns}}, {{background}} and {{style}} are filled in. Leave it as it is to use the default; manual hand-off then makes its own.",
						// The default isn't stored, so improvements to it reach everyone who hasn't written their own.
						get: () => s.promptTemplate || DEFAULT_PHOTO_PROMPT, set: v => s.promptTemplate = v === DEFAULT_PHOTO_PROMPT ? "" : v,
					}),
					CheckboxRow(ctx, {
						label: "Add photo details to my prompts",
						description: "Adds what's worn, the pose, demeanour and room to a prompt you wrote, unless it places them itself.",
						get: () => s.addDetails ?? true, set: v => s.addDetails = v,
					}),
					CheckboxRow(ctx, {
						label: "Include crafted names and descriptions",
						description: "Helps with custom items. These are players' own words; names of people here are taken out, others may remain.",
						get: () => s.craftText ?? false, set: v => s.craftText = v,
					}),
					CheckboxRow(ctx, {
						label: "Leave out repurposed or faded-away items",
						description: "Items moved, turned or resized a long way, or faded until they hardly show, aren't named: the model would draw them as they normally are. Small adjustments are still named, and a faded item is called see-through.",
						get: () => s.skipAdjusted ?? true, set: v => s.skipAdjusted = v,
					}),
				],
			},
		]);
	}

	/** "My character": what any photo of you says of you, whoever takes it. Shared with the room, as the photographer's client
	 *  builds the prompt; it cleans each of these again itself. */
	private selfRows(ctx: KitContext): HTMLElement[] {
		const s = this.settings;
		const own = (): SelfPortrait => s.self ?? {};
		const put = <K extends keyof SelfPortrait>(key: K, value: SelfPortrait[K]) => {
			const next: SelfPortrait = { ...own(), [key]: value };
			if (value === "" || value === false) delete next[key];
			s.self = Object.keys(next).length ? next : undefined;
		};
		// Age-themed text isn't used at all, by anyone's client: say so where it's typed, rather than let it vanish.
		const warning = Notice("");
		warning.setAttribute("role", "status");
		const check = () => {
			const unused = (["description", "demeanour", "avoid"] as const).filter(key => {
				const text = own()[key] ?? "";
				return key === "avoid" ? text.split(/[,;\n]/).some(part => !!part.trim() && !cleanOwnText(part, 40)) : !!text.trim() && !cleanOwnText(text, SELF_LIMITS[key]);
			});
			warning.textContent = unused.length
				? `Not used, as Photolab doesn't send age-play or school themes: your ${unused.join(", ")}.`
				: "";
		};
		const text = (key: "description" | "demeanour" | "avoid", props: { label: string; description: string; placeholder?: string; multiline?: boolean }) => TextRow(ctx, {
			...props, maxLength: SELF_LIMITS[key],
			get: () => own()[key] ?? "", set: v => { put(key, v.trim()); check(); },
		});
		check();
		return [
			SectionLabel("My character", "How you're described in any photo of you, whoever takes it, on top of what the picture shows. "
				+ "Shared with the room, so a photographer's game can use it; it's checked and cleaned there before use, and names of people here are taken out."),
			CheckboxRow(ctx, {
				label: "Never include my items list",
				description: "Nothing the game says of your appearance is named, not clothes, restraints, hair, eyes or skin tone: the picture alone shows them. Your pose, setting and anything below still are.",
				get: () => own().hideItems ?? false, set: v => put("hideItems", v),
			}),
			text("description", {
				label: "Character description", multiline: true,
				description: `Your own words about how you look, such as features, species traits, hair and makeup. Up to ${SELF_LIMITS.description} characters. Given as notes: where they differ from the picture, the picture is still right.`,
				placeholder: "e.g. fox ears and a bushy tail, freckles, silver eyeliner",
			}),
			text("demeanour", {
				label: "Demeanour",
				description: "How you carry yourself, in place of the one worked out from your reputation.",
				placeholder: "e.g. bratty, smirking, mischievous",
			}),
			SelectRow(ctx, {
				label: "Bust size",
				description: "Said in place of what the game's body gives, or nothing at all.",
				options: [
					{ value: "", label: "As the game draws it" },
					{ value: "unsaid", label: "Don't say" },
					{ value: "flat", label: "Flat" },
					{ value: "Small", label: "Small" },
					{ value: "Normal", label: "Medium" },
					{ value: "Large", label: "Large" },
					{ value: "XLarge", label: "Very large" },
				],
				get: () => own().bust ?? "", set: v => put("bust", v as SelfBust),
			}),
			SelectRow(ctx, {
				label: "Gender presentation",
				description: "Whether your face and body are drawn femme, masc, or leaning neither way. Automatic goes by your pronouns and the game's body.",
				options: [
					{ value: "", label: "Automatic" },
					{ value: "female", label: "Femme" },
					{ value: "male", label: "Masc" },
					{ value: "neutral", label: "Neither / both" },
				],
				get: () => own().look ?? "", set: v => put("look", v as SelfLook),
			}),
			text("avoid", {
				label: "Never draw on me",
				description: "Things to keep off you, separated by commas. Up to 12.",
				placeholder: "e.g. tattoos, high heels, smile",
			}),
			SelectRow(ctx, {
				label: "My crafted item text",
				description: "Whether your crafted items' names and descriptions go into a photo of you. They're your words; names of people here are taken out.",
				options: [
					{ value: "", label: "Photographer decides" },
					{ value: "always", label: "Always include" },
					{ value: "never", label: "Never include" },
				],
				get: () => own().craft ?? "", set: v => put("craft", v as SelfCraft),
			}),
			warning,
		];
	}

	Load(): void {
		super.Load();
		this._host.mount();
	}

	Exit(): void {
		this._host.unmount();
		super.Exit();
	}

	Unload(): void {
		this._host.unmount();
	}
}
