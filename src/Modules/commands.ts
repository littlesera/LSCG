import { BaseModule } from "base";
import { getModule, modules } from "modules";
import { ModuleCategory } from "Settings/setting_definitions";
import { escapeHtml, ExportSettings, getCharacterByNicknameOrMemberNumber, GetDelimitedList, hasRemotePermission, ImportSettings, LSCG_SendLocal, parseFromBase64, removeAllHooksByModule, SendAction, settingsSave, toItemBundle } from "../utils";
import { HypnoModule } from "./hypno";
import { ItemUseModule } from "./item-use";
import { CollarModule } from "./collar";
import { StateModule } from "./states";
import { LeashingModule } from "./leashing";
import { photoPanel } from "PhotoArt/panel";

/** Whether you may copy `target`'s outfit: BC's item permission (which takes in their blacklist, owner and lovers), then
 *  their own LSCG setting for it. Without LSCG, or on a version without the setting, only the item permission counts. */
export function canCopyOutfit(target: OtherCharacter): boolean {
	if (!ServerChatRoomGetAllowItem(Player, target))
		return false;
	const level = target.LSCG?.GlobalModule?.outfitCopy ?? "Public";
	if (level === "Nobody")
		return false;
	return hasRemotePermission(target, level, Player.MemberNumber!);
}

// Remote UI Module to handle configuration on other characters
// Can be used to "program" another character's hypnosis, collar, etc.
// Framework inspired from BCX
export class CommandModule extends BaseModule {   
    
	get states(): StateModule { return getModule<StateModule>("StateModule")!; }
	get hypno(): HypnoModule { return getModule<HypnoModule>("HypnoModule")!; }
	get collar(): CollarModule { return getModule<CollarModule>("CollarModule")!; }

	get commands(): ICommand[] {
		return [{
			Tag: "help",
			Description: ": Opens the help for LSCG commands",
			Action: (args, msg, parsed) => {
				const helpLines: string[] = [];
				const lightMode = (Player.ChatSettings!.ColorTheme!.indexOf("Light") > -1);
				const lscgColor = lightMode ? "slategrey" : "darkgrey";
				const commandColor = lightMode ? "midnightblue" : "mintcream";
				const descColor = lightMode ? "slategrey" : "moccasin";
				this.orderedCommands.forEach(c => {
					helpLines.push(`<br><b><span style="color:${lscgColor}">/lscg</span> <span style="color:${commandColor};text-decoration-line: underline;">${c.Tag}</span></b> <span style="color:${descColor}">${c.Description}</span>`);
				});
				const helpText = `<b>- Little Sera's Club Games -</b>${helpLines.join()}`;
				LSCG_SendLocal(helpText, false);
			},
		}, {
			Tag: "photos",
			Description: ": Open the camera roll: the photos you've taken, in stacks with their renderings",
			Action: () => {
				if (!photoPanel.showStacks()) LSCG_SendLocal("You have no photos yet. Take one with a camera or phone.", false);
			},
		}, {
			Tag: "show-triggers",
			Description: ": Reveal your current trigger word(s) to yourself",
			Action: () => {
				const hypnoTriggers = this.hypno.triggers;
				const awakenerTriggers = this.hypno.awakeners;
				const tightenTrigger = GetDelimitedList(this.collar.settings.tightTrigger);
				const loosenTrigger = GetDelimitedList(this.collar.settings.looseTrigger);

				const hypnoStr = !this.hypno.Enabled ? "<i>Hypnosis not enabled.</i>" : (this.states.settings.immersive ? "<i>Hypnosis triggers hidden while immersive...</i>" : `<b>Hypnosis:</b> ${escapeHtml(hypnoTriggers)}<br><b>Awakeners:</b> ${escapeHtml(awakenerTriggers)}`);
				const collarStr = !this.collar.settings.enabled ? "<i>Breathplay Collar not enabled.</i>" : (this.collar.settings.immersive ? "<i>Collar triggers hidden while immersive...</i>" : `<b>Collar Tighten:</b> ${escapeHtml(tightenTrigger)}<br><b>Collar Loosen:</b> ${escapeHtml(loosenTrigger)}`);

				LSCG_SendLocal(`Your current triggers are: <br>${hypnoStr}<br>${collarStr}`, false);
			},
		}, {
			Tag: "roll",
			Description: ": Make an unopposed activity roll and display the results.",
			Action: (args, msg, parsed) => {
				const roll = getModule<ItemUseModule>("ItemUseModule")?.UnopposedActivityRoll(Player);
				SendAction(`${CharacterNickname(Player)} makes an activity roll and gets: ${roll.Total} ${roll.TotalStr}`);
			},
		}, {
			Tag: "roll-attack",
			Description: "[defender] : Make a contested activity roll against another user where you are the attacker.",
			Action: (args, msg, parsed) => {
				if (!args) {
					LSCG_SendLocal("Please specify a defender for your roll.");
					return;
				}
				const tgt = getCharacterByNicknameOrMemberNumber(args);
				if (!tgt) {
					LSCG_SendLocal(`Defender ${args} not found.`);
					return;
				}
				const check = getModule<ItemUseModule>("ItemUseModule")?.MakeActivityCheck(Player, tgt);
				SendAction(`${CharacterNickname(Player)} makes an activity check attack against ${CharacterNickname(tgt)}!`);
				SendAction(`${CharacterNickname(Player)}: ${check.AttackerRoll.Total} ${check.AttackerRoll.TotalStr}-- ${CharacterNickname(tgt)}: ${check.DefenderRoll.Total} ${check.DefenderRoll.TotalStr}`);
			},
		}, {
			Tag: "roll-defend",
			Description: "[attacker] : Make a contested activity roll where you are defending against another user.",
			Action: (args, msg, parsed) => {
				if (!args) {
					LSCG_SendLocal("Please specify an attacker for your roll.");
					return;
				}
				const tgt = getCharacterByNicknameOrMemberNumber(args);
				if (!tgt) {
					LSCG_SendLocal(`Attacker ${args} not found.`);
					return;
				}
				const check = getModule<ItemUseModule>("ItemUseModule")?.MakeActivityCheck(tgt, Player);
				SendAction(`${CharacterNickname(Player)} makes an activity check defending from ${CharacterNickname(tgt)}!`);
				SendAction(`${CharacterNickname(Player)}: ${check.DefenderRoll.Total} ${check.DefenderRoll.TotalStr}-- ${CharacterNickname(tgt)}: ${check.AttackerRoll.Total} ${check.AttackerRoll.TotalStr}`);
			},
		}, {
			Tag: "escape",
			Description: ": If you are arm-grabbed or ear-pinched, will attempt to escape from their grip.",
			Action: (args, msg, parsed) => {
				getModule<LeashingModule>("LeashingModule")?.TryEscape();
			},
		}, {
			Tag: "emergency",
			Description: ": Use in case of emergency to revert all LSCG settings to their default values.",
			Action: (args, msg, parsed) => {
				if (confirm("Are you sure you want to reset all LSCG settings to their default values? If you have existing settings it's highly recommended you make a backup export first, if possible.")) {
					this.EmergencyRelease();
				}
			},
		}, {
			Tag: "conditions",
			Description: " [target?] : List which conditions are currently active on you or [target].",
			Action: (args, msg, parsed) => {
				const target = getCharacterByNicknameOrMemberNumber(args) as OtherCharacter;

				const targetName = !target ? CharacterNickname(Player) : CharacterNickname(target);
				const states = !target ? 
					this.states.States.filter(s => s.Active).map(s => s.Type) :
					target.LSCG.StateModule.states.filter(s => s.active).map(s => s.type);
				
				const stateList = states.map(s => `<li>${escapeHtml(s)}</li>`).join("");
				LSCG_SendLocal(`<div><b>Active Conditions on ${escapeHtml(targetName)}:</b><ul>${stateList}</ul></div>`, false);
			},
		}, {
			Tag: "get-outfit-code",
			Description: " [target?] : Prints the current base64 encoded item bundle array for yourself or [target].",
			Action: (args, msg, parsed) => {
				let target = getCharacterByNicknameOrMemberNumber(args);
				if (!target)
					target = Player;
				if (!target)
					return;
				const targetName = CharacterNickname(target);
				if (!target.IsPlayer() && !canCopyOutfit(target as OtherCharacter)) {
					LSCG_SendLocal(`${targetName} does not allow you to copy their outfit.`);
					return;
				}
				const items = target.Appearance.map(item => toItemBundle(item, target));
				const str = LZString.compressToBase64(JSON.stringify(items));
				navigator.clipboard.writeText(str);
				LSCG_SendLocal(`<b>Encoded Item Bundle Code for ${escapeHtml(targetName)} copied to clipboard.</b>`, false);
			},
		}, {
			Tag: "parse-code",
			Description: ": Reports what items/assets are in a compressed item code stored in the clipboard.",
			Action: (args, msg, parsed) => {
					const code = window.prompt("Compressed item code:");
					if (!code) {
						LSCG_SendLocal("No code entered.");
						return;
					}
				
					let items: ItemBundle[] = [];
					try {
						items = parseFromBase64<ItemBundle[]>(code) ?? [];
						if (!items.length)
							LSCG_SendLocal("Invalid code.");
					} catch {
						LSCG_SendLocal("Invalid code.");
					}

					const itemList = items.map(item => `<li>${escapeHtml(item.Group)} - ${escapeHtml(item.Name)}</li>`).join("");
					LSCG_SendLocal(`<div><b>Encoded Items:</b><ul>${itemList}</ul></div>`, false);
			},
		}, {
			Tag: "export",
			Description: ": Exports all LSCG settings into the clipboard.",
			Action: (args, msg, parsed) => {
				ExportSettings();
			},
		}, {
			Tag: "import",
			Description: ": Imports all LSCG settings from the clipboard, overwriting any current configuration.",
			Action: (args, msg, parsed) => {
				if (confirm("Importing settings will overwrite existing settings. \nAre you sure?")) {
					ImportSettings().then(() => {
						alert("LSCG settings imported");
					});

					// let compressed = window.prompt("LSCG Export string:");
					// if (!compressed) {
					// 	LSCG_SendLocal("No content entered.");
					// 	return;
					// }
					// localStorage.setItem(`LSCG_${Player.MemberNumber}_Backup`, CompressLSCGSettings());
					// if (ImportSettings(compressed))
					// 	LSCG_SendLocal(`<div><b>LSCG</b> settings Imported from clipboard. If this was in error, try using /lscg restore</div>`, false);
					// else
					// 	LSCG_SendLocal(`Failed to import LSCG settings from clipboard.`);
				}
			},
		}];
	}

	get moduleCommands(): ICommand[] {
		return modules().map(m => m.commands).reduce((a, b) => a.concat(b), []);
	}

	get allCommands(): ICommand[] {
		return this.moduleCommands.filter((c, ix, arr) => arr.indexOf(c) == ix);
	}

	get orderedCommands(): ICommand[] {
		const helpCommand = this.getSubcommand("help")!;
		const sorted = this.allCommands.filter(c => c.Tag != "help").sort((a, b) => a.Tag.localeCompare(b.Tag));
		return [helpCommand, ...sorted];
	}

	get subCommands(): string[] {
		return this.orderedCommands.map(c => c.Tag);
	}

	getSubcommand(name: string): ICommand | undefined {
		return this.allCommands.find(c => c.Tag.toLocaleLowerCase() == name.toLocaleLowerCase());
	}

    load(): void {
        CommandCombine([
            {
                Tag: "lscg",
                Description: "or <b>/lscg help</b> : Opens the help for LSCG commands",
				AutoComplete(parsed, low, msg) {
					
				},
                Action: (args, msg, parsed) => {
                    if (parsed.length <= 0) {
						this.getSubcommand("help")!.Action!("", msg, []);
					} else {
						const command = this.getSubcommand(parsed[0]);
						const subArgs = parsed.slice(1);
						command?.Action!(subArgs.join(" "), msg, subArgs);
					}
                },
            },
		]);
    }

    unload(): void {
        removeAllHooksByModule(ModuleCategory.Commands);
    }

	EmergencyRelease() {
		// Run Safeword action on all modules
		for (const m of modules()) {
			m.safeword();
			if (m.settingsStorage)
				(<any>Player.LSCG)[m.settingsStorage] = m.defaultSettings;
		}
		settingsSave(true);
	}
}