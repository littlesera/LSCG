import { h } from "tsx-dom";
import { GuiSubscreen } from "./settingBase";
import { PhotoArtSettingsModel, PhotoAllowance, PhotoBackend } from "./Models/photoArt";
import { DomSettingsHost } from "./domSettingsHost";
import { Button, ButtonRow, CheckboxRow, Chip, Expando, KitContext, Notice, openDialog, SectionLabel, SelectRow, Tabs, TextRow } from "Dom/kit";
import { CONTENT_LEVEL_NAMES, ContentLevel } from "PhotoArt/describe";
import { BackendConfig, BACKENDS } from "PhotoArt/providers";
import { accountVault, backendConfig, contentLimit, forgetSecrets, keepsLocal, needsUnlock, setKeepLocal, saveSecrets, setBackendValue, setShareValue, shareConfig, unlockSecrets } from "PhotoArt/localConfig";
import { ShareConfig, uploadPhoto } from "PhotoArt/share";
import { base64ToBlob } from "PhotoArt/providers";
import { DEFAULT_HANDOFF_STYLE, photoPanel } from "PhotoArt/panel";
import { DEFAULT_PHOTO_PROMPT, PhotoArtModule } from "Modules/photo-art";
import { PHOTO_ZONES, PhotoZone, ZONE_NOUN } from "PhotoArt/framing";
import { addBackend, backendList, makeMain, removeBackend, unlisted } from "PhotoArt/backendList";

interface Field {
	key: Exclude<keyof BackendConfig, "limit">;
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

const TIMEOUT: Field = { key: "timeout", label: "Wait up to (minutes)", advanced: true, description: "Before giving up on a picture, 60 at most. Default 3." };

const FIELDS: Record<PhotoBackend, Field[]> = {
	manual: [{
		key: "url", label: "Link to open",
		description: "Any page to take the photo to, such as an artist's commission page, or ChatGPT (the default), which also gets the prompt typed in.",
	}, {
		key: "prompt", label: "Prompt override", multiline: true, maxLength: 2000,
		description: "Optional, such as the words that start your own workflow. It replaces the shared prompt (Prompt tab) for manual hand-off. Left empty, the shared prompt is used if you've written one, and otherwise one is made from the photo.",
	}],
	openai: [
		API_KEY,
		{
			key: "quality", label: "Quality", options: [["", "Automatic"], ["low", "Low"], ["medium", "Medium"], ["high", "High"]],
			description: "Higher costs more and takes longer.",
		},
		MODEL, { key: "size", label: "Image size", advanced: true, description: "For example 1024x1536." }, TIMEOUT,
	],
	gemini: [API_KEY, MODEL, { key: "size", label: "Aspect ratio", advanced: true, description: "For example 9:16 or 1:1." }, TIMEOUT],
	// Picking the model is the point of OpenRouter, so it isn't tucked away.
	openrouter: [API_KEY, { ...MODEL, advanced: false }, TIMEOUT],
	pixai: [
		{ ...API_KEY, description: `From your PixAI profile; needs a PixAI membership. ${API_KEY.description}` },
		{ key: "style", label: "Style preset", description: "A PixAI style name, such as semi-realistic (the default), or none." },
		{ ...MODEL, description: "A PixAI model version ID. Only Tsubaki.3, the default, can use the photo as a reference." },
		{ key: "size", label: "Aspect ratio", advanced: true, description: "For example 9:16, 3:5 or 2:3." },
		{ key: "negative", label: "Undesired content", advanced: true, multiline: true, maxLength: 4000, description: "What to keep out of the picture." },
		TIMEOUT,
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
		TIMEOUT,
	],
	comfyui: [
		{ key: "url", label: "Server address", description: "Start ComfyUI with --enable-cors-header and this game's address." },
		{
			key: "workflow", label: "Workflow", multiline: true, maxLength: 200000,
			description: "Paste a workflow exported in API format, with {{prompt}}, {{image}} and {{seed}} where they go. Put {{negative}} in its negative prompt, so what should be left out is sent too.",
		},
		TIMEOUT,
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
			summary: () => `${BACKENDS[id].label}${backendList(s)[0] === id ? " (main)" : ""}${BACKENDS[id].configured(backendConfig(id)) ? "" : " - not set up yet"}`,
			content: [
				...this.backendRows(ctx, id),
				ButtonRow(ctx, {
					label: "Main backend", buttonLabel: "Make main", hidden: () => backendList(s)[0] === id,
					description: "Listed first, and used for the test and the prompt preview.",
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
		ctx.watch(() => {
			const wanted = backendList(s).map(id => rows.get(id)).filter((row): row is HTMLElement => !!row);
			// Only moved when the order changes, so a row that's being used keeps its focus.
			if (wanted.length !== list.children.length || wanted.some((row, i) => list.children[i] !== row)) list.replaceChildren(...wanted);
		});
		return list;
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

	/** Everything Photolab keeps in this browser (API keys, endpoints, workflows, the sharing keys), locked with a passphrase and kept
	 *  with the account, so a new browser, or a private window that forgets it each time, can have it back. The passphrase is only
	 *  ever typed here, and not kept. */
	private vaultRows(ctx: KitContext): HTMLElement[] {
		let phrase = "";
		let again = "";
		const note = Notice("");
		note.setAttribute("role", "status");
		const say = (text: string) => { note.textContent = text; };
		const done = (text: string) => { phrase = ""; again = ""; say(text); ctx.refresh(); };
		const synced = () => !keepsLocal();
		// Everything below is only for keeping a copy with the account.
		ctx.watch(() => { note.hidden = !synced(); });
		const unless = (element: HTMLElement) => { ctx.watch(() => { element.hidden = !synced(); }); return element; };
		return [
			CheckboxRow(ctx, {
				label: "Keep everything in this browser only",
				description: "Nothing of Photolab's setup goes with your account, not even the bucket name or public address, and no locked copy of your keys is kept. Turning it on brings what the account holds into this browser and removes it from the account (the locked copy is deleted). You enter your setup again in each new browser.",
				get: () => keepsLocal(), set: v => setKeepLocal(v),
			}),
			unless(SectionLabel("Keep my keys with my account", "Photolab's API keys, endpoints, workflows and sharing keys stay in this browser. Lock them with a passphrase to keep "
				+ "a copy with your account, and have them back in another browser, or a private window, by typing it. The server only gets the locked copy, but anyone who gets that copy "
				+ "can guess at the passphrase, so make it long: a few words. It can't be recovered; if you lose it, enter your keys again and set a new one. "
				+ "A style example picture isn't included.")),
			TextRow(ctx, {
				label: "Passphrase", secret: true, hidden: () => !synced(), get: () => phrase, set: v => { phrase = v; },
				description: "At least 10 characters.",
			}),
			TextRow(ctx, {
				label: "Repeat passphrase", secret: true, hidden: () => !synced() || needsUnlock(), get: () => again, set: v => { again = v; },
			}),
			ButtonRow(ctx, {
				label: "Unlock the saved keys", buttonLabel: "Unlock", hidden: () => !synced() || !accountVault(),
				description: "Opens what's saved with your account into this browser, over what's here.",
				onClick: button => {
					button.disabled = true;
					say("Unlocking…");
					void unlockSecrets(phrase).then(() => done("Unlocked: your keys and settings are back in this browser."), (error: Error) => say(error.message))
						.finally(() => { button.disabled = false; });
				},
			}),
			ButtonRow(ctx, {
				label: "Lock and save my keys", buttonLabel: "Save", hidden: () => !synced() || needsUnlock(),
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
				label: "Remove the saved copy from my account", buttonLabel: "Remove", hidden: () => !synced() || !accountVault(),
				description: "Deletes the locked copy. What's in this browser stays.",
				onClick: () => { forgetSecrets(); done("Removed from your account."); },
			}),
			note,
		];
	}

	/** Where photos are uploaded to be shared, and read back from. All of it stays in this browser. */
	private shareRows(ctx: KitContext, status: HTMLElement): HTMLElement[] {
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

		// What to set up on the host's side, which no setting here can do for you.
		const origin = typeof location === "undefined" ? "" : location.origin;
		const help = Notice("");
		ctx.watch(() => {
			help.hidden = custom();
			help.textContent = host() === "r2"
				? "On Cloudflare: 1) Make a bucket, and make its files public: connect a domain you own (best), or turn on its r2.dev address to try it out, which is rate limited. "
					+ `2) In the bucket's settings, add this CORS policy: [{"AllowedOrigins":["${origin}"],"AllowedMethods":["GET","PUT"],"AllowedHeaders":["*"]}]. `
					+ "3) Under R2 > Manage API tokens, make a token with Object Read & Write for this bucket alone, and paste its Access Key ID and Secret Access Key below."
				: `On the host: the bucket's files must be publicly readable, it must allow cross-origin PUT and GET from ${origin} (any headers), and the key must be allowed to write and list files.`;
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

		const advanced = [
			text("prefix", "Folder", "A folder in the bucket to keep the photos in, e.g. photos. Empty uses the top.", { hidden: custom }),
			CheckboxRow(ctx, {
				label: "Read the history from the bucket", hidden: custom,
				description: "Lists the bucket's photos for the History button; each file's name says who is in it, what kind, the room and the day.",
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
				description: "Sends who is in the photo, what kind it is, the room's name and the date with it, to find it by in the history. In a bucket they are part of the file's name; for a form upload, the fields title, subjects, type, room and date, and meta (all of them as JSON).",
				get: () => shareConfig().labels ?? true, set: v => setShareValue("labels", v),
			}),
			text("historyUrl", "History address", "Read with GET, with the same headers, to list the photos uploaded before. It answers with a list of links, or of objects with a url and any of title, subjects, type, room and date. Empty means no history.", { hidden: () => !custom() }),
			text("historyPath", "History list path", "Where the list is in the answer, e.g. data.photos. Empty if the answer is the list itself.", { hidden: () => !custom() || !shareConfig().historyUrl }),
		];
		return [
			SectionLabel("Share photos", "Uploads a photo to a web host you choose, then posts the link in chat, where the game shows the picture. "
				+ "Anyone with the link can see it, and it stays there until you remove it from your host. The bucket, public address and options go with your account (unless you keep everything in this browser only, on the General tab); the access keys, an S3 endpoint and a custom host stay in this browser, so on a new browser enter those again. Once a host is set up here, each photo and picture is uploaded as it comes, within the upload limit; Share and Send in the photo flyout post the link."),
			choice("host", "Host", [["r2", "Cloudflare R2"], ["s3", "Other S3-style bucket (AWS, Backblaze, MinIO…)"], ["custom", "Custom (my own server, or a Worker)"]]),
			help,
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
				description: "Uploads a one-pixel picture and shows the link it gets back.",
				onClick: button => {
					button.disabled = true;
					status.textContent = "Uploading…";
					void uploadPhoto(base64ToBlob(TEST_PICTURE), shareConfig(), { title: "Photolab test", subjects: [], type: "test", room: "", date: Date.now() })
						.then(link => { status.textContent = `It worked: ${link}`; }, (error: Error) => { status.textContent = error.message; })
						.finally(() => { button.disabled = false; });
				},
			}),
			status,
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
		const status = Notice("");
		const deleted = Notice("");
		// A new browser or a private window: nothing is set up here, but the account has it, locked.
		const locked = Notice("Your keys and settings are saved with your account, locked. Unlock them with your passphrase on the General tab.");
		ctx.watch(() => { locked.hidden = !needsUnlock(); });
		const shared = Notice("");
		shared.setAttribute("role", "status");
		deleted.setAttribute("role", "status");
		status.setAttribute("role", "status");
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
						description: "Who may send a photo of you to an outside service, such as an AI image generator, or to a person, who may make an adult picture from it. Applies even with processing off.",
						options: [
							{ value: "Nobody", label: "Nobody" },
							{ value: "Lovers", label: "Owner and lovers" },
							{ value: "Whitelist", label: "Owner, lovers and whitelist" },
							{ value: "Public", label: "Anyone with item permission" },
						],
						get: () => s.allowance ?? "Nobody", set: v => s.allowance = v as PhotoAllowance,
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
				label: "Backend",
				render: () => [
					locked,
					SectionLabel("Backends", "Each photo is offered to every backend in this list, one after another, and each keeps its own limit. "
						+ "Open one to set it up. The main one is also used for the test and the prompt preview."),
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
					ButtonRow(ctx, {
						label: "Test with a selfie", buttonLabel: "Test",
						description: "Sends a photo of you to the main backend. Costs the same as a real one.",
						hidden: () => !BACKENDS[s.backend]?.generate,
						onClick: button => {
							button.disabled = true;
							status.textContent = "Sending…";
							(this.module as PhotoArtModule).TestSelfie().then(image => {
								status.textContent = image ? "It worked." : "Sent.";
								if (image) photoPanel.add(image, "Test picture");
							}, (error: Error) => {
								status.textContent = error.message;
							}).finally(() => { button.disabled = false; });
						},
					}),
					status,
					ButtonRow(ctx, {
						label: "Preview the prompt", buttonLabel: "Preview",
						description: "Shows what a selfie of you would send to the main backend, and sends nothing. Free, and needs no camera. Includes the negative prompt and the described details, to check them against how you look.",
						onClick: button => {
							const module = this.module as PhotoArtModule;
							openDialog(button, ctx, "Prompt preview", () => {
								const box = <textarea readOnly rows={22} style="width:100%;font-family:monospace;font-size:0.85em" /> as HTMLTextAreaElement;
								const show = (zone: PhotoZone) => { box.value = module.PreviewPrompt(zone); };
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
								}), copied];
							});
						},
					}),
			],
			},
			{
				label: "Sharing",
				render: () => this.shareRows(ctx, shared),
			},
			{
				label: "Prompt",
				render: () => [
					TextRow(ctx, {
						label: "Picture style", maxLength: 200,
						description: "The look asked for, such as watercolour or anime. Goes into the written prompts, and into your own where you put {{style}}. NovelAI's look is set by its Prompt tags instead.",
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
				],
			},
		]);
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
