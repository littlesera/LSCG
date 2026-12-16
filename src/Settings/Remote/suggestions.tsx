import { h } from "tsx-dom";
import { RemoteGuiSubscreen } from "./remoteBase";
import { HelpInfo } from "Settings/settingBase";
import { InstructionDescription, LSCGHypnoInstruction, SUGGESTION_LIMIT } from "Settings/Models/hypno";
import { getActivities, ICONS, getActivityLabel, replace_template, sendLSCGCommandBeep, isCloth } from "utils";
import { RemoteHypnoBase } from "./hypno";
import { HypnoInstruction, HypnoModule, HypnoSuggestion } from "Modules/hypno";
import { getModule } from "modules";
import { CommandListener, CoreModule } from "Modules/core";
import { DomSettingsHost } from "Settings/domSettingsHost";
import { extensionInstructionIds, extensionInstructions, instructionLabel, isExtensionInstruction } from "api/hypno";
import { editableOptions, summarizeOptions } from "api/options";
import { optionRows } from "Settings/optionRows";
import { cleanDelay } from "stepDelay";
import { EFFECT_DURATIONS } from "constants/timing";
import { DelayConnector } from "Settings/delayConnector";
import { Button, ButtonRow, CheckboxRow, KitContext, Notice, openDialog, Panel, RuleTable, SectionLabel, SelectOption, SelectRow, TextRow, ZonePicker } from "Dom/kit";

export interface PoseSelection {
	upper: AssetPoseName | undefined | "";
	lower: AssetPoseName | undefined | "";
	full: AssetPoseName | undefined | "";
}

export interface ActivitySelection {
	name: ActivityName | "";
	group: string;
}

export interface ClothingSelection {
	all: boolean;
	random: boolean;
	groups: string[];
}

export interface ForgetSelection {
	all: boolean;
	instructions: LSCGHypnoInstruction[];
}

/** Instructions that take a free-text argument (a target, or a phrase). */
const TEXT_ARGUMENT_INSTRUCTIONS = [LSCGHypnoInstruction.activity, LSCGHypnoInstruction.follow, LSCGHypnoInstruction.say];
/** Instructions that can always target the speaker. */
const SPEAKER_ONLY_INSTRUCTIONS = [LSCGHypnoInstruction.activity, LSCGHypnoInstruction.follow];
/** Instructions that can target the subject themselves. */
const SELF_INSTRUCTIONS = [LSCGHypnoInstruction.activity];
/** Instructions with a list of choices (Configure…). */
const SELECTION_INSTRUCTIONS = [LSCGHypnoInstruction.activity, LSCGHypnoInstruction.strip, LSCGHypnoInstruction.pose, LSCGHypnoInstruction.forget];
/** Instructions a suggestion can only hold once. */
const UNREPEATABLE_INSTRUCTIONS: string[] = [LSCGHypnoInstruction.maid, LSCGHypnoInstruction.say, LSCGHypnoInstruction.denial, LSCGHypnoInstruction.insatiable];
/** Nothing can follow these. */
const TERMINATING_INSTRUCTIONS: string[] = [LSCGHypnoInstruction.maid];
/** An extension's instruction says for itself whether it can be repeated or followed. */
const isUnrepeatable = (type: string) => UNREPEATABLE_INSTRUCTIONS.includes(type) || !!extensionInstructions.get(type)?.unrepeatable;
const isTerminating = (type: string) => TERMINATING_INSTRUCTIONS.includes(type) || !!extensionInstructions.get(type)?.terminating;
const MAX_INSTRUCTIONS = 3;

function configLabels(instruction: string): [string, string] {
	switch (instruction) {
		case LSCGHypnoInstruction.activity:
		case LSCGHypnoInstruction.follow:
			return ["Target", "Configure specific target member id number or name"];
		case LSCGHypnoInstruction.say:
			return ["Phrase", "Configure specific phrase"];
		default:
			return ["N/A", ""];
	}
}

const options = (values: string[], none?: string): SelectOption[] =>
	[...(none !== undefined ? [{ value: "", label: none }] : []), ...values.map(v => ({ value: v, label: v }))];

export class RemoteSuggestions extends RemoteHypnoBase {
	subscreens: RemoteGuiSubscreen[] = [];

	get name(): string {
		return "Suggestions";
	}

	get icon(): string {
		return ICONS.PENDANT;
	}

	get help(): HelpInfo {
		return {
			label: "Open Hypnotic Suggestion Wiki on GitHub",
			link: "https://github.com/littlesera/LSCG/wiki/Hypnotic-Suggestions",
		};
	}

	get disabledReason(): string {
		let memberIdIsAllowed = ServerChatRoomGetAllowItem(Player, this.Character);
		if (this.overrideMemberIds.length > 0)
			memberIdIsAllowed = this.overrideMemberIds.indexOf(Player.MemberNumber!) > -1;

		const passTranceReq = this.Character.LSCG.StateModule.states.find(s => s.type == "hypnotized")?.active ?? false;
		const passHypnotizerReq = !this.settings.suggestionRequireHypnotizer || this.Character.LSCG.StateModule.states.find(s => s.type == "hypnotized")?.activatedBy == Player.MemberNumber;

		if (!memberIdIsAllowed)
			return replace_template("You do not have access to %OPP_POSSESSIVE% mind...", this.Character);
		if (!passTranceReq)
			return replace_template("%OPP_NAME% has too much willpower to let you in...", this.Character);
		if (!passHypnotizerReq)
			return replace_template("%OPP_NAME% seems suggestable, but not to you...", this.Character);
		if (!this.settings.allowSuggestions)
			return replace_template("%OPP_NAME% is resisting any hypnotic suggestions...", this.Character);
		else
			return "Section is Unavailable";
	}

	get enabled(): boolean {
		let memberIdIsAllowed = ServerChatRoomGetAllowItem(Player, this.Character);
		if (this.overrideMemberIds.length > 0)
			memberIdIsAllowed = this.overrideMemberIds.indexOf(Player.MemberNumber!) > -1;

		const passTranceReq = this.Character.LSCG.StateModule.states.find(s => s.type == "hypnotized")?.active ?? false;
		const passHypnotizerReq = !this.settings.suggestionRequireHypnotizer || this.Character.LSCG.StateModule.states.find(s => s.type == "hypnotized")?.activatedBy == Player.MemberNumber;

		return this.settings.enabled && 
				(this.Character.IsOwnedByPlayer() ||
					(this.settings.allowSuggestions &&
					memberIdIsAllowed &&
					passTranceReq &&
					passHypnotizerReq));
	}


	private _host = new DomSettingsHost("lscg-remote-suggestion-settings", this, () => this.build());

	RemovedSuggestions: HypnoSuggestion[] = [];
	Suggestions: HypnoSuggestion[] | undefined = undefined;

	Load(): void {
		this.Suggestions = undefined;
		this.RemovedSuggestions = [];
		if (this.Character.MemberNumber)
			sendLSCGCommandBeep(this.Character.MemberNumber, "get-suggestions", []);

		getModule<CoreModule>("CoreModule").RegisterCommandListener({
			id: "remote_suggestion",
			command: "get-suggestions-response",
			func: (sender: number, msg: LSCGMessageModel) => {
				if (sender == this.Character.MemberNumber)
					this.Suggestions = msg.command?.args.find(a => a.name == "suggestions")?.value as HypnoSuggestion[];
				super.Load();
				this._host.remount();
			},
		} as CommandListener);
		this._host.mount();
	}

	/** The base marks any canvas click as a change; suggestions are sent on their own, on Exit. */
	Click(): void {
		const dirty = this.dirty;
		super.Click();
		this.dirty = dirty;
	}

	Exit(): void {
		this._host.unmount();
		super.Exit();

		if (this.Character.MemberNumber)
			sendLSCGCommandBeep(this.Character.MemberNumber, "set-suggestions", [{
				name: "suggestions",
				value: this.Suggestions?.filter(s => !!s.trigger) ?? [],
			}, {
				name: "removed",
				value: this.RemovedSuggestions,
			}]);
		getModule<CoreModule>("CoreModule").RemoveCommandListenerById("remote_suggestion");
	}

	Unload(): void {
		this._host.unmount();
	}

	private build(): Node {
		const suggestions = this.Suggestions;
		if (!suggestions)
			return Panel([Notice("Loading...")]);

		const ctx = new KitContext();
		return Panel([
			SectionLabel("Induce suggestion", "Induce a new hypnotic suggestion into the subject. Suggestions without a trigger phrase are discarded when you leave."),
			RuleTable(ctx, {
				rows: () => suggestions,
				max: SUGGESTION_LIMIT,
				addLabel: "+ Induce new suggestion",
				deleteLabel: "Delete suggestion",
				create: () => new HypnoSuggestion(`Suggestion No. ${suggestions.length + 1}`),
				canDelete: sg => this.IsSuggestionOwner(sg),
				onDelete: sg => this.RemovedSuggestions.push(sg),
				columns: [
					{
						header: "Name", kind: "text", width: "20%", maxLength: 255, tooltip: "Name this hypnotic suggestion for future reference",
						get: sg => sg.name, set: (sg, v) => sg.name = v || sg.name, disabled: sg => !this.IsSuggestionOwner(sg),
					},
					{
						header: "Trigger phrase", kind: "text", width: "20%", maxLength: 255, placeholder: "Required", tooltip: "Trigger phrase for this suggestion.",
						get: sg => sg.trigger, set: (sg, v) => sg.trigger = v, disabled: sg => !this.IsSuggestionOwner(sg),
					},
					{
						header: "Instructions", kind: "custom",
						render: sg => {
							const edit = Button("Edit…", () => this.openSuggestionDialog(edit, ctx, sg), { class: "lscg-kit-edit" });
							const summary = (sg.instructions ?? []).map(i => i.type).join(" → ") || "No instructions yet";
							return <div class="lscg-kit-details">
								<small class="lscg-kit-desc lscg-kit-summary" title={`Installed by: ${sg.installedByName} [${sg.installedBy}]`}>{summary}</small>
								{edit}
							</div> as HTMLElement;
						},
						get: () => "", set: () => {},
					},
					{
						header: "Exclusive", kind: "checkbox", width: "6em", tooltip: "If checked, only the creator of this suggestion can view, edit, or trigger it.",
						get: sg => sg.exclusive ?? false, set: (sg, v) => sg.exclusive = v, disabled: sg => !this.IsSuggestionOwner(sg),
					},
				],
			}),
		]);
	}

	IsSuggestionOwner(suggestion: HypnoSuggestion): boolean {
		// Must match HypnoModule._senderCanChangeSuggestion on the receiving side, which is what actually decides.
		return !(this.settings.limitSuggestionMod ?? true) || suggestion.installedBy == Player.MemberNumber || this.Character.IsOwnedByPlayer();
	}

	get ActualInstructions(): string[] {
		return [...Object.values<string>(LSCGHypnoInstruction), ...extensionInstructionIds()]
			.filter(e => e != LSCGHypnoInstruction.none && (this.settings.blockedInstructions ?? []).indexOf(e) == -1);
	}

	/** Instructions slot `ix` may hold: anything not blocked, minus unrepeatable ones used in another slot. */
	AvailableInstructions(suggestion: HypnoSuggestion, ix: number): string[] {
		const taken = suggestion.instructions.map(i => i.type).filter((t, i) => i != ix && isUnrepeatable(t));
		return this.ActualInstructions.filter(t => taken.indexOf(t) == -1);
	}

	PreviousInstructionIsTerminating(suggestion: HypnoSuggestion, ix: number): boolean {
		return ix > 0 && isTerminating(suggestion.instructions[ix - 1]?.type ?? LSCGHypnoInstruction.none);
	}

	/** The suggestion's instructions, in order. A slot appears once the one before it is filled. */
	private openSuggestionDialog(anchor: HTMLElement, ctx: KitContext, sg: HypnoSuggestion) {
		sg.instructions ??= [];
		openDialog(anchor, ctx, sg.name || "Suggestion", dctx => {
			const container = <div class="lscg-kit-panel" /> as HTMLElement;
			dctx.watch(() => {
				const rows: HTMLElement[] = [<small class="lscg-kit-desc">{`Installed by: ${sg.installedByName} [${sg.installedBy}]`}</small> as HTMLElement];
				for (let ix = 0; ix < MAX_INSTRUCTIONS && ix <= sg.instructions.length && !this.PreviousInstructionIsTerminating(sg, ix); ix++)
					rows.push(...this.instructionRows(dctx, sg, ix, ctx));
				container.replaceChildren(...rows);
			});
			return [container];
		});
	}

	private instructionRows(dctx: KitContext, sg: HypnoSuggestion, ix: number, screenCtx: KitContext): HTMLElement[] {
		// Rows are rebuilt on every change, so each gets its own context that just forwards changes up.
		const rctx = new KitContext(() => dctx.changed());
		const instruction = sg.instructions[ix] as HypnoInstruction | undefined;
		const type = instruction?.type;
		const available: string[] = this.AvailableInstructions(sg, ix);
		if (type && available.indexOf(type) < 0) available.unshift(type);
		// An empty slot can stay empty; the last of several can be removed. The first can't be once set.
		const removable = !instruction || (ix > 0 && ix == sg.instructions.length - 1);
		// How long this instruction waits after the one above it. It doesn't change which rows there are, so it forwards past the dialog's own
		// rebuild (which would close it mid-edit) straight to the screen behind.
		const delay = instruction && ix > 0 ? DelayConnector(new KitContext(() => screenCtx.changed()), {
			custom: () => cleanDelay(instruction.delay),
			normal: () => EFFECT_DURATIONS.SUGGESTION_INSTRUCTION_DELAY,
			set: ms => { if (ms === undefined) delete instruction.delay; else instruction.delay = ms; },
		}) : undefined;
		const rows: HTMLElement[] = [
			...(delay ? [delay] : []),
			SectionLabel(`Instruction #${ix + 1}`),
			SelectRow(rctx, {
				label: "Instruction", description: type ? InstructionDescription(type) : "A suggested instruction.",
				options: [
					...(removable ? [{ value: "", label: "None" }] : []),
					// An extension's instructions are listed together under their own heading, like extension spell effects.
					...available.map<SelectOption>(v => ({ value: v, label: instructionLabel(v), ...(isExtensionInstruction(v) ? { group: "From extensions", icon: "extension" as const } : {}) })),
				],
				get: () => type ?? "",
				set: v => {
					if (!v) sg.instructions.splice(ix, 1);
					else sg.instructions[ix] = new HypnoInstruction(v);
				},
			}),
		];
		if (!instruction || !type) return rows;

		const self = () => instruction.arguments["self"] ?? false;
		if (TEXT_ARGUMENT_INSTRUCTIONS.indexOf(type) > -1)
			rows.push(TextRow(rctx, {
				label: configLabels(type)[0], description: configLabels(type)[1], maxLength: 1000,
				get: () => instruction.arguments["config"] ?? "", set: v => instruction.arguments["config"] = v, disabled: self,
			}));
		if (SPEAKER_ONLY_INSTRUCTIONS.indexOf(type) > -1)
			rows.push(CheckboxRow(rctx, {
				label: "Speaker only", description: "Subject will always target the speaker",
				get: () => instruction.arguments["speakerOnly"] ?? false, set: v => instruction.arguments["speakerOnly"] = v,
			}));
		if (SELF_INSTRUCTIONS.indexOf(type) > -1)
			rows.push(CheckboxRow(rctx, {
				label: "Self", description: "Subject will always target themselves",
				get: self, set: v => instruction.arguments["self"] = v,
			}));
		// An extension's own settings, behind a button like LSCG's own choices.
		const def = extensionInstructions.get(type);
		if (def && def.options.length > 0) {
			const current = () => editableOptions(def.options, instruction.arguments["options"]);
			rows.push(ButtonRow(rctx, {
				label: "Configure", description: summarizeOptions(def.options, current()), buttonLabel: "Configure…",
				onClick: button => openDialog(button, dctx, `${def.label}: configure`, sctx => optionRows(sctx, def.options, current, patch => instruction.arguments["options"] = { ...current(), ...patch })),
			}));
		}
		if (SELECTION_INSTRUCTIONS.indexOf(type) > -1)
			rows.push(ButtonRow(rctx, {
				label: "Configure", description: this.selectionSummary(instruction), buttonLabel: "Configure…",
				onClick: button => openDialog(button, dctx, `${type}: configure`, sctx => this.selectionRows(sctx, instruction)),
			}));
		return rows;
	}

	private selectionSummary(instruction: HypnoInstruction): string {
		const sel = instruction.arguments["selection"];
		if (!sel) return "Nothing chosen yet.";
		switch (instruction.type) {
			case LSCGHypnoInstruction.activity: return sel.name ? `${sel.name} on ${sel.group}` : "Nothing chosen yet.";
			case LSCGHypnoInstruction.pose: return [sel.full, sel.upper, sel.lower].filter(p => !!p).join(", ") || "No pose";
			case LSCGHypnoInstruction.strip: return sel.all ? "All slots" : sel.random ? "Random slot" : (sel.groups ?? []).join(", ") || "No slots";
			case LSCGHypnoInstruction.forget: return sel.all ? "All instructions" : (sel.instructions ?? []).join(", ") || "Nothing";
			default: return "";
		}
	}

	/** The choices for an instruction's "Configure…" dialog. Edits go straight into its selection. */
	private selectionRows(ctx: KitContext, instruction: HypnoInstruction): HTMLElement[] {
		const args = instruction.arguments;
		switch (instruction.type) {
			case LSCGHypnoInstruction.activity: {
				const sel: ActivitySelection = args["selection"] ??= { name: "", group: "" };
				const isSelf = () => args["self"] ?? false;
				const groups = AssetGroup.filter(g => g.IsItem() && !g.MirrorActivitiesFrom && AssetActivitiesForGroup("Female3DCG", g.Name).length);
				const group = () => groups.find(g => g.Name == sel.group);
				const activityOptions = (g: AssetGroup): SelectOption[] => getActivities(g, isSelf())
					.map(a => ({ value: a.Name, label: getActivityLabel(a, g, isSelf()), detail: a.Name }))
					.sort((a, b) => a.label.localeCompare(b.label));
				// The activity list depends on the zone, so it's rebuilt when the zone changes.
				const activityRow = <div /> as HTMLElement;
				let shownGroup: string | undefined;
				ctx.watch(() => {
					if (shownGroup === sel.group && activityRow.firstChild) return;
					shownGroup = sel.group;
					const g = group();
					activityRow.replaceChildren(g
						? SelectRow(ctx, {
							label: "Activity", description: "Select an activity for this instruction",
							options: activityOptions(g),
							get: () => sel.name, set: v => sel.name = v as ActivityName,
						})
						: Notice("Please Select a Zone"));
				});
				const pickZone = (name: string) => {
					sel.group = name;
					const g = group();
					const names = g ? activityOptions(g).map(o => o.value) : [];
					if (names.indexOf(sel.name) < 0) sel.name = (names[0] ?? "") as ActivityName;
				};
				return [
					<div class="lscg-kit-zone-layout">
						{ZonePicker(ctx, {
							character: this.Character, groups: () => groups,
							selected: () => sel.group, highlighted: g => g.Name == sel.group, onPick: g => pickZone(g.Name),
						})}
						<div class="lscg-kit-panel">
							{SelectRow(ctx, {
								label: "Zone", description: "Click a zone on the character, or pick it here.",
								options: [{ value: "", label: "— choose zone —" }, ...groups.map(g => ({ value: g.Name, label: g.Description || g.Name }))],
								get: () => sel.group, set: pickZone,
							})}
							{activityRow}
						</div>
					</div> as HTMLElement,
				];
			}
			case LSCGHypnoInstruction.pose: {
				const sel: PoseSelection = args["selection"] ??= { lower: "", upper: "", full: "" };
				const poses = (category: string) => PoseFemale3DCG.filter(p => p.Category == category).map(p => p.Name);
				return [
					SelectRow(ctx, {
						label: "Full pose", description: "Overrides the upper and lower pose.",
						options: options(poses("BodyFull"), "None"), get: () => sel.full ?? "",
						set: v => { sel.full = v as AssetPoseName; if (v) { sel.upper = ""; sel.lower = ""; } },
					}),
					SelectRow(ctx, {
						label: "Upper pose", options: options(poses("BodyUpper"), "None"),
						get: () => sel.upper ?? "", set: v => sel.upper = v as AssetPoseName, disabled: () => !!sel.full,
					}),
					SelectRow(ctx, {
						label: "Lower pose", options: options(poses("BodyLower"), "None"),
						get: () => sel.lower ?? "", set: v => sel.lower = v as AssetPoseName, disabled: () => !!sel.full,
					}),
				];
			}
			case LSCGHypnoInstruction.strip: {
				const sel: ClothingSelection = args["selection"] ??= { all: false, random: false, groups: [] };
				const slots = AssetGroup.filter(g => g.Family === this.Character.AssetFamily && g.Category === "Appearance" && g.AllowCustomize && isCloth(g, false)).map(g => g.Name);
				return [
					CheckboxRow(ctx, {
						label: "All slots", get: () => sel.all,
						set: v => { sel.all = v; if (v) sel.random = false; },
					}),
					CheckboxRow(ctx, {
						label: "Random", get: () => sel.random,
						set: v => { sel.random = v; if (v) sel.all = false; },
					}),
					SectionLabel("Select clothing slots"),
					...slots.map(slot => CheckboxRow(ctx, {
						label: slot, get: () => !sel.random && (sel.all || sel.groups.indexOf(slot) > -1),
						set: v => sel.groups = [...sel.groups.filter(g => g != slot), ...(v ? [slot] : [])],
						disabled: () => sel.all || sel.random,
					})),
				];
			}
			case LSCGHypnoInstruction.forget: {
				const sel: ForgetSelection = args["selection"] ??= { all: false, instructions: [] };
				return [
					CheckboxRow(ctx, { label: "All instructions", get: () => sel.all, set: v => sel.all = v }),
					SectionLabel("Select instructions to forget"),
					...HypnoModule.forgettableInstruction.map(i => CheckboxRow(ctx, {
						label: i, get: () => sel.all || sel.instructions.indexOf(i) > -1,
						set: v => sel.instructions = [...sel.instructions.filter(x => x != i), ...(v ? [i] : [])],
						disabled: () => sel.all,
					})),
				];
			}
			default:
				return [];
		}
	}
}
