import { h } from "tsx-dom";
import { GuiSubscreen } from "./settingBase";
import { PhotoArtSettingsModel, PhotoAllowance, PhotoBackend } from "./Models/photoArt";
import { DomSettingsHost } from "./domSettingsHost";
import { Button, ButtonRow, CheckboxRow, Chip, Expando, KitContext, Notice, openDialog, SectionLabel, SelectRow, Tabs, TextRow } from "Dom/kit";
import { CONTENT_LEVEL_NAMES, ContentLevel } from "PhotoArt/describe";
import { BackendConfig, BACKENDS } from "PhotoArt/providers";
import { backendConfig, contentLimit, setBackendValue, setShareValue, shareConfig } from "PhotoArt/localConfig";
import { ShareConfig, uploadPhoto } from "PhotoArt/share";
import { base64ToBlob } from "PhotoArt/providers";
import { DEFAULT_HANDOFF_STYLE, photoPanel } from "PhotoArt/panel";
import { DEFAULT_PHOTO_PROMPT, PhotoArtModule } from "Modules/photo-art";
import { PHOTO_ZONES, PhotoZone, ZONE_NOUN } from "PhotoArt/framing";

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

	private backendRows(ctx: KitContext, backend: PhotoBackend): HTMLElement[] {
		const hidden = () => this.settings.backend !== backend;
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

	/** Where photos are uploaded to be shared, and read back from. All of it stays in this browser. */
	private shareRows(ctx: KitContext, status: HTMLElement): HTMLElement[] {
		const s = this.settings;
		type TextKey = "url" | "field" | "key" | "headers" | "path" | "publicUrl" | "historyUrl" | "historyPath";
		const text = (key: TextKey, label: string, description: string,
			extra: { secret?: boolean; multiline?: boolean; hidden?: () => boolean; maxLength?: number } = {}) => TextRow(ctx, {
			label, description, hidden: extra.hidden, secret: extra.secret, multiline: extra.multiline, maxLength: extra.maxLength ?? 2000,
			get: () => shareConfig()[key] ?? "", set: v => setShareValue(key, v),
		});
		const choice = <K extends "method" | "answer" | "format">(key: K, label: string, options: [string, string][], hidden?: () => boolean) => SelectRow(ctx, {
			label, hidden, options: options.map(([value, text]) => ({ value, label: text })),
			get: () => String(shareConfig()[key] ?? ""), set: v => setShareValue(key, v as ShareConfig[K]),
		});
		const posting = () => shareConfig().method !== "PUT";
		const advanced = [
			text("headers", "Headers (JSON)", "{{key}} is replaced by the key, and a header that uses it is left out while there is none. {{name}}, {{title}}, {{subjects}}, {{type}}, {{room}} and {{date}} work here and in the address.", { multiline: true, maxLength: 4000 }),
			choice("format", "Upload as", [["jpeg", "JPEG (small, shows everywhere)"], ["webp", "WebP (smaller)"], ["png", "PNG (as taken, large)"]]),
			SelectRow(ctx, {
				label: "Upload up to",
				description: "Photos more explicit than this are not uploaded. Anyone with a link can see the picture, so be careful with \"exposed\". Judged from clothing slots.",
				options: [ContentLevel.Clothed, ContentLevel.Restrained, ContentLevel.Exposed].map(l => ({ value: String(l), label: CONTENT_LEVEL_NAMES[l] })),
				get: () => String(shareConfig().limit ?? ContentLevel.Restrained), set: v => setShareValue("limit", Number(v)),
			}),
			CheckboxRow(ctx, {
				label: "Label uploads",
				description: "Sends who is in the photo, what kind it is, the room's name and the date with it, to find it by in the history. For a form upload they are the fields title, subjects, type, room and date, and meta (all of them as JSON).",
				get: () => shareConfig().labels ?? true, set: v => setShareValue("labels", v),
			}),
			text("historyUrl", "History address", "Read with GET, with the same headers, to list the photos uploaded before. It answers with a list of links, or of objects with a url and any of title, subjects, type, room and date. Empty means no history."),
			text("historyPath", "History list path", "Where the list is in the answer, e.g. data.photos. Empty if the answer is the list itself.", { hidden: () => !shareConfig().historyUrl }),
		];
		return [
			SectionLabel("Share photos", "Uploads a photo to a web host you choose, then posts the link in chat, where the game shows the picture. "
				+ "Anyone with the link can see it, and it stays there until you remove it from your host. The address and key stay in this browser, and nothing is uploaded unless you ask, or turn on automatic upload below."),
			text("url", "Upload address", "https, or http on localhost. {{name}} is replaced by the file's name. The host must allow calls from this page (CORS) and give back a link."),
			choice("method", "Send as", [["POST", "A form, with the file in it"], ["PUT", "The file itself, to the address"]]),
			text("field", "Form field", "The name of the field the file is in. Default file.", { hidden: () => !posting() }),
			text("key", "Key", "Sent in the headers (Authorization: Bearer by default). Kept in this browser only; other mods on this page could read it, so use a key that can only upload.", { secret: true }),
			choice("answer", "The link is", [["json", "In the JSON answer"], ["text", "The whole answer"], ["template", "Built from the file name"]]),
			text("path", "Link path", "Where the link is in the JSON answer, e.g. url or data.link", { hidden: () => (shareConfig().answer ?? "json") !== "json" }),
			text("publicUrl", "Link address", "The link to the picture, e.g. https://pics.example.com/{{name}}", { hidden: () => shareConfig().answer !== "template" }),
			CheckboxRow(ctx, {
				label: "Upload each photo automatically",
				description: "Uploads every photo and picture as it comes, within the upload limit, so each is ready to share. Off, you upload or share each one yourself, from the flyout.",
				get: () => s.autoShare ?? false, set: v => s.autoShare = v,
			}),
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
					SelectRow(ctx, {
						label: "Send photos to",
						options: (Object.keys(BACKENDS) as PhotoBackend[]).map(id => ({ value: id, label: BACKENDS[id].label })),
						get: () => s.backend ?? "manual", set: v => s.backend = v as PhotoBackend,
					}),
					...(Object.keys(FIELDS) as PhotoBackend[]).flatMap(id => this.backendRows(ctx, id)),
					ButtonRow(ctx, {
						label: "Test with a selfie", buttonLabel: "Test",
						description: "Sends a photo of you to this backend. Costs the same as a real one.",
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
						description: "Shows what a selfie of you would send to this backend, and sends nothing. Free, and needs no camera. Includes the negative prompt and the described details, to check them against how you look.",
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
