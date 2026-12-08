import { GuiSubscreen } from "./settingBase";
import { PhotoArtSettingsModel, PhotoAllowance, PhotoBackend } from "./Models/photoArt";
import { DomSettingsHost } from "./domSettingsHost";
import { ButtonRow, CheckboxRow, KitContext, Notice, SectionLabel, SelectRow, Tabs, TextRow } from "Dom/kit";
import { CONTENT_LEVEL_NAMES, ContentLevel } from "PhotoArt/describe";
import { BackendConfig, BACKENDS } from "PhotoArt/providers";
import { backendConfig, contentLimit, setBackendValue } from "PhotoArt/localConfig";
import { DEFAULT_HANDOFF_STYLE, photoPanel } from "PhotoArt/panel";
import { DEFAULT_PHOTO_PROMPT, PhotoArtModule } from "Modules/photo-art";

interface Field {
	key: Exclude<keyof BackendConfig, "limit">;
	label: string;
	description?: string;
	secret?: boolean;
	multiline?: boolean;
	maxLength?: number;
	options?: string[];
}

const API_KEY: Field = {
	key: "key", label: "API key", secret: true,
	description: "Kept in this browser only. Other mods on this page could read it, so use a separate key with a spending limit.",
};
const MODEL: Field = { key: "model", label: "Model", description: "Model names change often. Empty uses the default." };

const FIELDS: Record<PhotoBackend, Field[]> = {
	manual: [{
		key: "url", label: "Link to open",
		description: "ChatGPT, your custom GPT or project, an artist's commission page. You send the photo, and pay, there yourself.",
	}, {
		key: "prompt", label: "Your prompt", multiline: true, maxLength: 2000,
		description: "What to put in the message, such as the words that start your workflow. {{description}}, {{pose}}, {{attitude}}, {{pronouns}} and {{background}} are filled in. Empty writes one from the options below.",
	}],
	openai: [API_KEY, MODEL, { key: "size", label: "Image size", description: "For example 1024x1536." }],
	gemini: [API_KEY, MODEL, { key: "size", label: "Aspect ratio", description: "For example 9:16 or 1:1." }],
	openrouter: [API_KEY, MODEL],
	pixai: [
		{ ...API_KEY, description: `From your PixAI profile; needs a PixAI membership. ${API_KEY.description}` },
		{ ...MODEL, description: "A PixAI model version ID. Only Tsubaki.3, the default, can use the photo as a reference." },
		{ key: "size", label: "Aspect ratio", description: "For example 9:16, 3:5 or 2:3." },
		{ key: "style", label: "Style preset", description: "A PixAI style name, such as semi-realistic (the default), or none." },
		{ key: "negative", label: "Undesired content", multiline: true, maxLength: 4000, description: "What to keep out of the picture." },
	],
	novelai: [
		{ ...API_KEY, label: "API token", description: `A persistent API token from your NovelAI account settings. ${API_KEY.description}` },
		MODEL,
		{ key: "prompt", label: "Prompt tags", multiline: true, maxLength: 2000, description: "Used instead of the Prompt tab. {{tags}}, {{scene}}, {{pose}}, {{attitude}}, {{pronouns}} and {{background}} are filled in." },
		{ key: "negative", label: "Undesired content", multiline: true, maxLength: 2000, description: "What to keep out of the picture." },
		{
			key: "mode", label: "How to use the photo", options: ["text", "reference", "redraw"],
			description: "text: the photo isn't sent, only a written description. reference: also sends it as a character reference (5 extra Anlas each). redraw: paints over it, keeping its pose.",
		},
		{
			key: "angle", label: "Camera angle", options: ["varied", "three-quarter", "side", "above", "below", "behind", "front"],
			description: "varied: a different angle each time, never from behind. Redraw keeps the photo's own angle.",
		},
		{
			key: "size", label: "Picture size", options: ["normal", "large"],
			description: "large draws more detail, and costs Anlas even on Opus.",
		},
		{ key: "guidance", label: "Prompt guidance", description: "How closely to follow the prompt. Lower is softer, higher sharper. Default 5." },
		{ key: "refStrength", label: "Reference strength", description: "Reference only, 0 to 5. Higher stays closer to the character but copies more of its pose. Default 1.5." },
		{ key: "strength", label: "Redraw strength", description: "Redraw only. 0.01 stays close to the photo, 0.99 changes it most. Default 0.45." },
	],
	custom: [
		{ key: "url", label: "URL", maxLength: 2000, description: "https, or http on localhost. The service must allow calls from this page." },
		API_KEY,
		{ key: "headers", label: "Headers (JSON)", multiline: true, maxLength: 4000, description: "{{key}} is replaced by the API key." },
		{
			key: "body", label: "Body (JSON)", multiline: true, maxLength: 10000,
			description: "{{prompt}}, {{image_base64}}, {{image_data_url}} and {{key}} are replaced. In a form body, {{image}} attaches the file.",
		},
		{ key: "bodyType", label: "Body type", options: ["json", "form"] },
		{
			key: "response", label: "Answer", options: ["json", "binary", "none"],
			description: "json: image inside the answer. binary: the answer is the image. none: send only, e.g. a webhook to an artist.",
		},
		{ key: "path", label: "Image path", description: "Where the image is in a json answer, e.g. data.0.b64_json" },
	],
	comfyui: [
		{ key: "url", label: "Server address", description: "Start ComfyUI with --enable-cors-header and this game's address." },
		{
			key: "workflow", label: "Workflow", multiline: true, maxLength: 200000,
			description: "Paste a workflow exported in API format, with {{prompt}}, {{image}} and {{seed}} where they go.",
		},
	],
};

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
	private _host = new DomSettingsHost("lscg-photo-art-settings", this, () => this.build());

	get name(): string {
		return "Photo Art";
	}

	get icon(): string {
		return "Assets/Female3DCG/ClothAccessory/Preview/Camera1.png";
	}

	get settings(): PhotoArtSettingsModel {
		return super.settings as PhotoArtSettingsModel;
	}

	private backendRows(ctx: KitContext, backend: PhotoBackend): HTMLElement[] {
		const hidden = () => this.settings.backend !== backend;
		const rows: HTMLElement[] = FIELDS[backend].map(field => {
			const props = {
				label: field.label, description: field.description, hidden,
				get: () => backendConfig(backend)[field.key] ?? "",
				set: (v: string) => setBackendValue(backend, field.key, v as never),
			};
			return field.options
				? SelectRow(ctx, { ...props, options: field.options.map(o => ({ value: o, label: o })) })
				: TextRow(ctx, { ...props, secret: field.secret, multiline: field.multiline, maxLength: field.maxLength });
		});
		const levels = [ContentLevel.Clothed, ContentLevel.Restrained, ContentLevel.Exposed].filter(l => l <= BACKENDS[backend].maxLimit);
		rows.push(SelectRow(ctx, {
			label: "Send up to", hidden,
			description: "Photos more explicit than this are not sent here. Judged from clothing slots, so check the preview.",
			options: levels.map(l => ({ value: String(l), label: CONTENT_LEVEL_NAMES[l] })),
			get: () => String(contentLimit(backend)),
			set: v => setBackendValue(backend, "limit", Number(v)),
		}));
		if (backend === "manual") rows.push(...this.handOffRows(ctx, hidden));
		if (backend === "novelai") rows.push(...this.styleRows(ctx, hidden));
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
				description: "A picture whose look you want, such as a favourite from ChatGPT. Reference only; 5 more Anlas each. Kept in this browser.",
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

	private handOffRows(ctx: KitContext, hidden: () => boolean): HTMLElement[] {
		const s = this.settings;
		return [
			TextRow(ctx, {
				label: "Style", hidden, maxLength: 200,
				description: "Goes into the written prompt. These four apply while both Your prompt and the Prompt tab are empty.",
				get: () => s.handOffStyle || DEFAULT_HANDOFF_STYLE, set: v => s.handOffStyle = v,
			}),
			CheckboxRow(ctx, {
				label: "Preserve character design", hidden, description: "Ask for the same identity, outfit and details.",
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
		status.setAttribute("role", "status");
		return Tabs([
			{
				label: "General",
				render: () => [
					CheckboxRow(ctx, {
						label: "Enable photo art", description: "After Take Photo, offer to turn the picture into artwork.",
						get: () => s.enabled ?? false, set: v => s.enabled = v,
						disabled: () => !Player.LSCG.GlobalModule.enabled,
					}),
					SelectRow(ctx, {
						label: "Who can send images of me",
						description: "Who may send a photo of you to an AI or artist, who may draw it as adult art. Applies even with photo art off.",
						options: [
							{ value: "Nobody", label: "Nobody" },
							{ value: "Lovers", label: "Owner and lovers" },
							{ value: "Whitelist", label: "Owner, lovers and whitelist" },
							{ value: "Public", label: "Anyone with item permission" },
						],
						get: () => s.allowance ?? "Nobody", set: v => s.allowance = v as PhotoAllowance,
					}),
					SelectRow(ctx, {
						label: "Send photos to", description: "Set it up on the Backend tab.",
						options: (Object.keys(BACKENDS) as PhotoBackend[]).map(id => ({ value: id, label: BACKENDS[id].label })),
						get: () => s.backend ?? "manual", set: v => s.backend = v as PhotoBackend,
					}),
					CheckboxRow(ctx, {
						label: "Ask before sending", description: "Show each photo with a Send button first. NovelAI always asks, as its rules require.",
						get: () => s.confirm ?? true, set: v => s.confirm = v,
					}),
					SectionLabel("Before you send", "A sent photo goes to a third party. Many AI services refuse adult content and may act "
						+ "against accounts that keep submitting it. API use is billed to you, separately from any chat subscription."),
				],
			},
			{
				label: "Backend",
				render: () => [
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
				],
			},
			{
				label: "Prompt",
				render: () => [
					TextRow(ctx, {
						label: "Prompt or brief", multiline: true, maxLength: 2000,
						description: "Sent with the photo. {{description}}, {{tags}}, {{pose}}, {{attitude}}, {{pronouns}} and {{background}} are filled in. Empty uses the default. Manual hand-off builds its own from its Backend options until you write one here.",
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
						description: "Helps draw custom items. These are players' own words; names of people here are taken out, others may remain.",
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
