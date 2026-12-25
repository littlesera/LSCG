//import bcModSDKRef from "bondage-club-mod-sdk";
import { GetDotedPathType, PatchHook } from "bondage-club-mod-sdk";
import bcModSDKRef from "bondage-club-mod-sdk";
import { getModule } from "modules";
import { CoreModule } from "Modules/core";
import { ActivityEntryModel } from "Settings/Models/activities";
import { StateConfig } from "Settings/Models/states";
import { StripLevel } from "Settings/Models/cursed-item";
import { OutfitOption } from "Settings/Models/magic";
import { ModuleCategory } from "Settings/setting_definitions";
import { debounce, includes, trim } from "lodash-es";
import { SettingsModel } from "Settings/Models/settings";
import { lt } from "semver";
import { regEscape } from "./regEscape";
import { OutfitCollectionModule } from "Modules/outfitCollection";
import { isFileInputEvent } from "./types/guards";
import { emit } from "api/events";

export const LSCG_CHANGES: string = "https://github.com/littlesera/LSCG/releases/latest";
export const LSCG_TEAL: string = "#00d5d5";

// Included in bcModSDK now
//type PatchHook = (args: any[], next: (args: any[]) => any) => any;
interface IPatchedFunctionData {
	name: string;
	hooks: {
		hook: PatchHook;
		priority: number;
		module: ModuleCategory | null;
		removeCallback: () => void;
	}[];
}

const patchedFunctions: Map<string, IPatchedFunctionData> = new Map();

export const bcModSDK = bcModSDKRef.registerMod({
	name: "LSCG",
	fullName: "Little Sera's Club Games",
	version: LSCG_VERSION.startsWith("v") ? LSCG_VERSION.slice(1) : LSCG_VERSION,
	repository: "https://github.com/littlesera/LSCG",
});

export function patchFunction(target: string, patches: Record<string, string>): void {
	bcModSDK.patchFunction(target, patches);
}

export function callOriginal<TFunctionName extends string>(
	target: TFunctionName,
	args: [...Parameters<GetDotedPathType<typeof globalThis, TFunctionName>>],
	context?: any,
): ReturnType<GetDotedPathType<typeof globalThis, TFunctionName>> {
	return bcModSDK.callOriginal(target, args);
}

//do not touch this
export async function waitFor(func: { (): any; (): boolean; (): any; }, cancelFunc = () => false) {
    while (!func()) {
        if (cancelFunc()) return false;
        await sleep(10);
    }
    return true;
}

export function sleep(ms: number | undefined) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parseMsgWords(msg: string): RegExpMatchArray | null {
    const lowerMsg = msg.toLowerCase();
    const lowerMsgWords = lowerMsg.match(/\b(\w+)\b/g);
    return lowerMsgWords;
}

export function getCharacter(memberNumber: number | undefined | null) {
	return ChatRoomCharacter.find(c => c.MemberNumber === memberNumber) ?? null;
}

export function getCharacterByNicknameOrMemberNumber(tgt: string): Character | undefined {
	if (!tgt)
		return undefined;
	tgt = tgt.normalize("NFKC").toLocaleLowerCase();
	let tgtC: Character | undefined | null;
	if (CommonIsNumeric(tgt))
		tgtC = getCharacter(+tgt);
	if (!tgtC) {
		tgtC = ChatRoomCharacter.find(c => CharacterNickname(c).normalize("NFKC").toLocaleLowerCase() == tgt);
	}
	if (!tgtC) {
		tgtC = ChatRoomCharacter.find(c => c.Name.normalize("NFKC").toLocaleLowerCase() == tgt);
	}
	return tgtC;
}

export function setOrIgnoreBlush(blushLevel: ExpressionName | null) {
	const blushLevels: string[] = [
		"Default",
		"Low",
		"Medium",
		"High",
		"VeryHigh",
		"Extreme",
		"ShortBreath",
	];

	const currentBlush = WardrobeGetExpression(Player).Blush ?? "Default";
	const ix = blushLevels.indexOf(currentBlush);
	const newIx = blushLevels.indexOf(blushLevel ?? "");
	if (newIx > ix) {
		CharacterSetFacialExpression(Player, "Blush", blushLevel);
	}
}

export function IsBlockedSender(memberNumber: number | undefined | null): boolean {
	if (memberNumber == null || memberNumber === Player.MemberNumber)
		return false;
	return !!(Player.GhostList?.includes(memberNumber) || Player.BlackList?.includes(memberNumber));
}

export function OnWhisper(priority: number, module: ModuleCategory, callback: (data: any, sender: Character | null, msg: string, metadata: any) => void) {
	hookFunction("ChatRoomMessage", priority, (args, next) => {
        const data = args[0];
		const sender = getCharacter(data.Sender);
        if (!IsBlockedSender(data.Sender) && data.Type == "Whisper")
            callback(data, sender, data.Content, data.Dictionary);
		next(args);
    }, module);
}

export function OnChat(priority: any, module: ModuleCategory, callback: (data: any, sender: Character | null, msg: string, metadata: any) => void) {
    hookFunction("ChatRoomMessage", priority, (args, next) => {
        const data = args[0];
		const sender = getCharacter(data.Sender);
        if (!IsBlockedSender(data.Sender) && (data.Type == "Chat" || data.Type == "Whisper"))
            callback(data, sender, data.Content, data.Dictionary);
		next(args);
    }, module);
}

export function OnAction(priority: any, module: ModuleCategory, callback: (data: any, sender: Character | null, msg: string, metadata: any) => void) {
    hookFunction("ChatRoomMessage", priority, (args, next) => {
        const data = args[0];
		const sender = getCharacter(data.Sender);
        if (!IsBlockedSender(data.Sender) && (data.Type == "Action" || data.Type == "Emote"))
			callback(data, sender, data.Content, data.Dictionary);
		next(args);
    }, module);
}

export function OnActivity(priority: any, module: ModuleCategory, callback: (data: any, sender: Character | null, msg: string, metadata: any) => void) {
    hookFunction("ChatRoomMessage", priority, (args, next) => {
        const data = args[0];
		const sender = getCharacter(data.Sender);
        if (!IsBlockedSender(data.Sender) && data.Type == "Activity")
			callback(data, sender, data.Content, data.Dictionary);
		next(args);
    }, module);
}

function initPatchableFunction(target: string): IPatchedFunctionData {
	let result = patchedFunctions.get(target);
	if (!result) {
		result = {
			name: target,
			hooks: [],
		};
		patchedFunctions.set(target, result);
	}
	return result;
}

export function hookBCXCurse(listener: (v: { action: "remove" | "add" | "swap" | "update" | "color" | "autoremove"; group: string; }) => void): boolean {
	if (!window.bcx)
		return false;
	window.bcx?.getModApi("LSCG").on?.("curseTrigger", listener);
	return true;
}

export function hookBCXVoice(listener: (v: {message: string, timer: number, sender: number}) => void) {
	if (!window.bcx)
		return false;
	window.bcx?.getModApi("LSCG").on?.("bcxLocalMessage", listener);
	return true;
}

export function hookFunction<FunctionName extends string>(target: FunctionName, priority: number, hook: PatchHook<GetDotedPathType<typeof globalThis, FunctionName>>, module: ModuleCategory | null = null): () => void {
	const data = initPatchableFunction(target);

	if (data.hooks.some(h => h.hook === hook)) {
		console.error(`LSCG: Duplicate hook for "${target}"`, hook);
		return () => null;
	}

	const removeCallback = bcModSDK.hookFunction(target, priority, hook);

	data.hooks.push({
		hook,
		priority,
		module,
		removeCallback,
	});
	data.hooks.sort((a, b) => b.priority - a.priority);
	return removeCallback;
}

/** Calls `callback(true)` now, then `callback(false)` whenever the game canvas moves or resizes. Returns a cleanup function.
 *  Use this instead of hooking "CurrentScreenFunctions.Resize": BC replaces that object on every screen change, and the
 *  mod SDK only resolves a hooked path the first time, so later hooks attach to a stale function and never run. */
export function onCanvasResize(callback: (load: boolean) => void): () => void {
	const onResize = () => callback(false);
	window.addEventListener("resize", onResize);
	const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(onResize) : null;
	observer?.observe(MainCanvas.canvas);
	callback(true);
	return () => {
		window.removeEventListener("resize", onResize);
		observer?.disconnect();
	};
}

export function removeHooksByModule(target: string, module: ModuleCategory): boolean {
	const data = initPatchableFunction(target);

	for (let i = data.hooks.length - 1; i >= 0; i--) {
		if (data.hooks[i].module === module) {
			data.hooks[i].removeCallback();
			data.hooks.splice(i, 1);
		}
	}

	return true;
}

export function removeAllHooksByModule(module: ModuleCategory): boolean {
	for (const data of patchedFunctions.values()) {
		for (let i = data.hooks.length - 1; i >= 0; i--) {
			if (data.hooks[i].module === module) {
				data.hooks[i].removeCallback();
				data.hooks.splice(i, 1);
			}
		}
	}

	return true;
}

export function SendAction(action: string, sender: Character | null = null) {
	const msg = replace_template(action, sender);
    ServerSend("ChatRoomChat", {Content: "Beep", Type: "Action", Dictionary: [
		// EN
		{ Tag: "Beep", Text: "msg" },
		// CN
		{ Tag: "发送私聊", Text: "msg" },
		// DE
		{ Tag: "Biep", Text: "msg" },
		// FR
		{ Tag: "Sonner", Text: "msg" },
		// Message itself
		{ Tag: "msg", Text: msg },

	]});
}

export function SendChat(msg: string) {
    ServerSend("ChatRoomChat", {Type: "Chat", Content: msg});
}

const _templateTokenPattern = /%[A-Z_]+%/g;

export function replace_template(text: string, source: Character | null = null, fallbackSourceName: string = "") {
    const result = text;

	const isPlayerMale = Player.GetPronouns() === "HeHim";

	const possessive = isPlayerMale ? "His" : "Her";
	const intensive = isPlayerMale ? "Him" : "Her";
	const pronoun = isPlayerMale ? "He" : "She";
	const namePossessiveDirect = (`${CharacterNickname(Player)}'s`);
	const namePossessive = source?.IsPlayer() ? (isPlayerMale ? "his own" : "her own") : namePossessiveDirect;

	const opp_pronounItem = source?.GetPronouns() ?? "TheyThem";
	const isOppMale = opp_pronounItem == "HeHim";

	const oppName = source?.IsPlayer() ? (isOppMale ? "himself" : "herself") : source ? CharacterNickname(source) : fallbackSourceName;
	const oppNameOrPronoun = source?.IsPlayer() ? (isOppMale ? "he" : "she") : source ? CharacterNickname(source) : fallbackSourceName;
	const oppNamePossessiveDirect = (`${source ? CharacterNickname(source) : fallbackSourceName}'s`);
	const oppNamePossessive = source?.IsPlayer() ? (isOppMale ? "his own" : "her own") : oppNamePossessiveDirect;
	const oppPossessive = isOppMale ? "His" : "Her";
	const oppIntensive = source == Player ? (isOppMale ? "Himself" : "Herself") : (isOppMale ? "Him" : "Her");
	const oppPronoun = isOppMale ? "He" : "She";

    const tokenMap: Record<string, string> = {
		"%NAME%": CharacterNickname(Player),
		"%POSSESSIVE%": possessive.toLocaleLowerCase(),
		"%NAME_POSSESSIVE_DIRECT%": namePossessiveDirect,
		"%NAME_POSSESSIVE%": namePossessive,
		"%PRONOUN%": pronoun.toLocaleLowerCase(),
		"%INTENSIVE%": intensive.toLocaleLowerCase(),
		"%CAP_POSSESSIVE%": possessive,
		"%CAP_PRONOUN%": pronoun,
		"%CAP_INTENSIVE%": intensive,
		"%OPP_NAME%": oppName,
		"%OPP_PRONOUN%": oppPronoun.toLocaleLowerCase(),
		"%OPP_NAME_POSSESSIVE_DIRECT%": oppNamePossessiveDirect,
		"%OPP_NAME_POSSESSIVE%": oppNamePossessive,
		"%OPP_NAME_OR_SELF_PRONOUN%": oppNameOrPronoun,
		"%OPP_POSSESSIVE%": oppPossessive.toLocaleLowerCase(),
		"%OPP_INTENSIVE%": oppIntensive.toLocaleLowerCase(),
		"%CAP_OPP_PRONOUN%": oppPronoun,
		"%CAP_OPP_POSSESSIVE%": oppPossessive,
		"%CAP_OPP_INTENSIVE%": oppIntensive,
	};
    return result.replace(_templateTokenPattern, token => tokenMap[token] ?? token);
}

export function getRandomInt(max: number) {
    return Math.floor(Math.random() * max);
}

export function getRandomEntry<T>(arr: T[]) {
	return arr[getRandomInt(arr.length)];
}

let backupWarned = false;

/** Keeps a copy of the settings in this browser, in case the server's goes missing. Best effort, and says whether it was kept: the
 *  browser's storage is one small space shared by every mod on the page, and when it's full the copy is skipped, never the login
 *  or the save that called for it. The old copy may be what's taking the room, and one left behind would be restored in place
 *  of newer settings, so a copy that can't be replaced is dropped. */
export function keepSettingsBackup(settings: string): boolean {
    const key = `LSCG_${Player.MemberNumber}_Backup`;
    try {
        localStorage.setItem(key, settings);
        return true;
    } catch {
        // Try again with the old copy gone.
    }
    try {
        localStorage.removeItem(key);
        localStorage.setItem(key, settings);
        return true;
    } catch (error) {
        if (!backupWarned) console.warn("LSCG: Couldn't keep a backup of the settings in this browser; its storage is full.", error);
        backupWarned = true;
        return false;
    }
}

let pendingPublish = false;

const executeSettingsSave = () => {
    const shouldPublish = pendingPublish;
    pendingPublish = false;

    if (!Player.ExtensionSettings) {
        Player.ExtensionSettings = <ExtensionSettings>{};
    }

    Player.ExtensionSettings.LSCG = LZString.compressToBase64(JSON.stringify(Player.LSCG));
    keepSettingsBackup(Player.ExtensionSettings.LSCG);

    // try {
	// 	let cleaned = CleanDefaultsFromSettings(Player.LSCG);
	// 	let cleanedAndCompressed = LZString.compressToBase64(JSON.stringify(cleaned));
	// 	let cleanedDataSize = GetDataSizeReport(cleanedAndCompressed, false)?.sizeBytes;
	// 	let currentDataSize = GetDataSizeReport(Player.ExtensionSettings.LSCG, false)?.sizeBytes;
	// 	console.debug(`LSCG Save Size: ${currentDataSize} bytes, with clean it could be: ${cleanedDataSize} bytes`);
    // } catch (error) {
    //     console.debug(`Error during experimental clean: ${error}`);
    // }

    ServerPlayerExtensionSettingsSync("LSCG");

    if (shouldPublish) {
        getModule<CoreModule>("CoreModule")?.SendPublicChanges();
    }
    emit("settings.saved", { published: shouldPublish });
};

const debouncedSave = debounce(executeSettingsSave, 1000, {
    leading: true,
    trailing: true,
    maxWait: 1000,
});

export function settingsSave(publish: boolean = false) {
    pendingPublish = pendingPublish || publish;
    debouncedSave();
}

export function CompressLSCGSettings(): string {
	return LZString.compressToBase64(JSON.stringify(Player.LSCG));
}

export function ExportSettings(): string {
	return downloadText(CompressLSCGSettings());
}

export function downloadText(text: string, filename?: string | undefined): string {
	if (!filename) {
		filename = `Export-${Player.MemberNumber}-${Date.now()}.lscg`;
	}

	downloadBlob(new Blob([text], { type: "text/plain" }), filename);
	return filename;
}

export function downloadBlob(blob: Blob, filename: string): void {
	const url = window.URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = filename;

	document.body.appendChild(link);
	link.click();
	document.body.removeChild(link);

	window.URL.revokeObjectURL(url);
}

export function parseFromBase64<T>(data: string): T | undefined {
	try {
		const parsed = LZString.decompressFromBase64(data);
		if (!parsed) return undefined;
		return JSON.parse(parsed) as T;
	} catch (e) {
		console.error(`failed to parse ${data}!`);
		return undefined;
	}
}

export function parseFromUTF16<T>(data: string): T | undefined {
	try {
		const parsed = LZString.decompressFromUTF16(data);
		if (!parsed) return undefined;
		return JSON.parse(parsed) as T;
	} catch (e) {
		console.error(`failed to parse ${data}!`);
		return undefined;
	}
}

export function requestFileDrop(): Promise<string | undefined> {
	return new Promise<string | undefined>((resolve) => {
		// Create the input element
		const input = document.createElement("input");
		input.type = "file";

		// Optional: Filter for specific files (e.g., .json or images)
		// input.accept = ".json, .txt";

		// Listen for the selection
		input.onchange = async (e) => {
			if (!e || !isFileInputEvent(e))
				return;
			const file = e.target.files[0];
			if (file) {
				const text = await file.text();
				resolve(text);
			}
		};

		// Trigger the OS file dialog
		input.click();
	});
}

export async function ImportSettings() {
	const fileContent = await requestFileDrop();

	if (fileContent) {
		handleImportString(fileContent);
	}
}

export function handleImportString(val: string): boolean {
	if (!val) return false;
	try {
		const oldSettings = structuredClone(Player.LSCG);
		// Importing overwrites what's there, so it isn't done without a copy of it to restore.
		if (!keepSettingsBackup(LZString.compressToBase64(JSON.stringify(oldSettings)))) return false;
		const parsed = parseFromBase64<SettingsModel>(val);
		if (!!parsed && !!parsed.GlobalModule) {
			if (lt(parsed.Version, LSCG_VERSION)) {
				return false;
			}
			Player.LSCG = parsed; //Object.assign(Player.LSCG, parsed);
			Player.LSCG.Version = oldSettings.Version;
			Player.LSCG.Guide = oldSettings.Guide;
			Player.LSCG.ActivityModule.stats = Object.assign({}, oldSettings.ActivityModule.stats);
			Player.LSCG.CollarModule.stats = Object.assign({}, oldSettings.CollarModule.stats);
			Player.LSCG.HypnoModule.stats = Object.assign({}, oldSettings.HypnoModule.stats);
			Player.LSCG.InjectorModule.stats = Object.assign({}, oldSettings.InjectorModule.stats);
			if (Player.LSCG.MiscModule)
				Player.LSCG.MiscModule.stats = Object.assign({}, oldSettings.MiscModule?.stats);
			settingsSave(true);
			return true;
		} else
			return false;
	}
	catch (error) {
		console.error("LSCG Error on Import");
		return false;
	}
}

export function CleanDefaultsFromSettings(settings: SettingsModel) : SettingsModel {
	const newObj = structuredClone(settings);
	Object.keys(newObj).forEach(key => {
		const defaultModule = getModule(key);
		const settingModule = (newObj as unknown as Record<string, unknown>)[key];
		if (!!defaultModule && !!defaultModule.defaultSettings) {
			const defaults = defaultModule.defaultSettings as unknown as Record<string, unknown>;
			_compareAndTrimObjects(defaults, settingModule);
		}
	});
	return newObj;
}

function _compareAndTrimObjects(defaults: any, settings: any) {
	if (!defaults || !settings)
		return;
	Object.keys(defaults).forEach(dk => {
		const defaultVal = defaults[dk];
		let settingVal = settings[dk];
		if (!Array.isArray(settingVal)) {
			if (typeof defaultVal === "number")
				settingVal = parseInt(settings[dk]);

			if (typeof settingVal === "object")
				_compareAndTrimObjects(defaultVal, settingVal);
			else if (defaultVal === settingVal)
				delete settings[dk];
		} else if (JSON.stringify(defaultVal) === JSON.stringify(settingVal)) {
			delete settings[dk];
		}
	});
}

/** Checks if the `obj` is an object (not null, not array) */
export function isObject(obj: unknown): obj is Record<string, any> {
	return !!obj && typeof obj === "object" && !Array.isArray(obj);
}

export function escapeRegExp(string: string) {
	return regEscape(string ?? "").toLocaleLowerCase();
}

const _phraseRegexCache = new Map<string, RegExp>();

export function isPhraseInString(string: string, phrase: string, ignoreOOC: boolean = false) {
	if (!string || string === "")
		return false;
	// An empty phrase would match anything (its pattern is just the edges), and never means "everything" when someone gives a phrase.
	if (!phrase || phrase.trim() === "")
		return false;
	let praseMatch = _phraseRegexCache.get(phrase);
	if (!praseMatch) {
		// Punctuation edges too: "[changing]?" has no \b after "]" (#669)
		praseMatch = new RegExp("(\\b|^|\\s|[^\\w\\s])" + escapeRegExp(phrase) + "(\\b|$|\\s|[^\\w\\s])", "i");
		_phraseRegexCache.set(phrase, praseMatch);
	}
	const oocParsed = ignoreOOC ? string : excludeParentheticalContent(string);
	return praseMatch.test(oocParsed);
}

export function addCustomEffect(C: Character | null, effect: LSCGEffectName): boolean {
	if (!C)
		C = Player;
	let updated = false;
	const emoticon = C.Appearance.find((a) => a.Asset.Name === "Emoticon");
	if (!emoticon) {
		return updated;
	}

	const allowEffect = (emoticon.Asset.AllowEffect as LSCGEffectName[]) ??= [];
	allowEffect.push(effect);

	if (!emoticon.Property) {
		emoticon.Property = {};
		updated = true;
	}
	if (!emoticon.Property.Effect) {
		emoticon.Property.Effect = [];
		updated = true;
	}
	const propEffect = (emoticon.Property.Effect as LSCGEffectName[]);
	if (!propEffect.includes(effect)) {
		propEffect.push(effect);
		updated = true;
	}

	if (updated && ServerPlayerIsInChatRoom() && C == Player) {
		ChatRoomCharacterUpdate(Player);
		//CharacterRelease(Player, true);
	}
	return updated;
}

export function removeCustomEffect(C: Character | null, effect: LSCGEffectName): boolean  {
	if (!C)
		C = Player;
	const emoticon = C.Appearance.find((a) => a.Asset.Name === "Emoticon");
	let updated = false;

	const propEffect = (emoticon?.Property?.Effect ?? []) as LSCGEffectName[];
	const effIndex = propEffect.indexOf(effect);
	if (effIndex !== -1) {
		propEffect.splice(effIndex, 1);
		updated = true;
	}
	if (updated && ServerPlayerIsInChatRoom() && C == Player) {
		ChatRoomCharacterUpdate(Player);
	}
	return updated;
}

export function isAllowedMember(member: Character | undefined) {
	return !!member && ServerChatRoomGetAllowItem(member, Player);
}

/** Who may reach a wearer's remote settings: BC's own interaction levels, plus friends. */
export type RemoteAccessLevel = "Public" | "PublicExceptBlacklist" | "Friends" | "Dominants" | "Whitelist" | "Lovers" | "Owner";

/** The levels, from the most open to the most closed, as the settings screens list them. */
export const REMOTE_ACCESS_LEVELS: readonly RemoteAccessLevel[] = ["Public", "PublicExceptBlacklist", "Friends", "Dominants", "Whitelist", "Lovers", "Owner"];

export const REMOTE_LEVEL_LABELS: Record<RemoteAccessLevel, string> = {
	Public: "Everyone, no exceptions",
	PublicExceptBlacklist: "Everyone, except blacklist",
	Friends: "Friends, whitelist, lovers and owner",
	Dominants: "Owner, lovers, whitelist and dominants",
	Whitelist: "Owner, lovers and whitelist",
	Lovers: "Owner and lovers",
	Owner: "Owner only",
};

/** Whether `memberNumber` may configure `wearer` at `level`; each level but the open ones is a set of people that includes the owner.
 *  Friend lists aren't synced for other characters, so only the wearer's own client can enforce "Friends". "Dominants" is BC's own
 *  rule for its interaction level of the same name: not blacklisted, and dominant enough compared to the wearer (25 points allowed). */
export function hasRemotePermission(wearer: Character, level: RemoteAccessLevel, memberNumber: number): boolean {
	if (wearer.IsOwnedByMemberNumber(memberNumber)) return true;
	const lover = wearer.IsLoverOfMemberNumber(memberNumber);
	const whitelisted = wearer.WhiteList?.includes(memberNumber) ?? false;
	switch (level) {
		case "Owner": return false;
		case "Lovers": return lover;
		case "Whitelist": return lover || whitelisted;
		case "Dominants": {
			if (wearer.BlackList?.includes(memberNumber)) return false;
			const sender = getCharacter(memberNumber);
			const dominantEnough = !!sender && ReputationCharacterGet(sender, "Dominant") + 25 >= ReputationCharacterGet(wearer, "Dominant");
			return lover || whitelisted || dominantEnough;
		}
		case "Friends": return lover || whitelisted || (wearer.IsPlayer() ? (Player.FriendList?.includes(memberNumber) ?? false) : true);
		case "PublicExceptBlacklist": return !(wearer.BlackList?.includes(memberNumber) ?? false);
		case "Public": return true;
		default: return false;
	}
}

export function drawSvg(
	ctx: CanvasRenderingContext2D,
	icon: string,
	x: number, y: number,
	width: number, height: number,
	baseSize: number,
	alpha: number,
	lineWidth: number,
	fillColor: string,
	strokeColor: string = "black",
) {
	ctx.save();
	ctx.globalAlpha = alpha;
	ctx.translate(x, y);
	ctx.scale(width / baseSize, height / baseSize);
	ctx.fillStyle = fillColor;
	if (strokeColor) {
		ctx.strokeStyle = strokeColor;
	}
	ctx.lineWidth = lineWidth;
	const p = new Path2D(icon);
	ctx.fill(p);
	if (strokeColor) {
		ctx.stroke(p);
	}
	ctx.restore();
}

export function getPlayerVolume(modifier: number) {
	return AudioVolumeFromModifier(modifier);
}

/** Sends an LSCG packet to the room, or only to `to` when given. A packet only one player needs shouldn't be delivered to everyone. */
export function sendLSCGMessage(msg: LSCGMessageModel, to?: number) {
	msg.IsLSCG = true;
	msg.version = LSCG_VERSION;
	const packet = {
		Type: "Hidden",
		Content: "LSCGMsg",
		Sender: Player.MemberNumber,
		...(to !== undefined ? { Target: to } : {}),
		Dictionary: [
			{
				message: msg,
			} as LSCGMessageDictionaryEntry,
		],
	};

	ServerSend("ChatRoomChat", packet as unknown as ServerChatRoomMessage);
}

export function sendLSCGBeep(target: number, msg: LSCGMessageModel) {
	msg.IsLSCG = true;
	ServerSend("AccountBeep", {
		MemberNumber: target,
		BeepType: "Leash", // Hijack "Leash" BeepType to bypass friends-only server restriction
		IsSecret: true,
		Message: msg,
	} as unknown as ServerAccountBeepRequest);
}

/** A command is only for its target: the server hands it to them alone, instead of to everyone in the room to ignore. */
export function sendLSCGCommand(target: Character, commandName: LSCGCommandName | LSCGExtensionCommandName, commandArgs: {name: string, value: any}[] = []) {
	const to = target?.MemberNumber;
	sendLSCGMessage(<LSCGMessageModel>{
		IsLSCG: true,
		type: "command",
		reply: false,
		settings: null,
		target: target?.MemberNumber ?? -1,
		version: LSCG_VERSION,
		command: {
			name: commandName,
			args: commandArgs,
		},
	}, typeof to === "number" && Number.isInteger(to) && to > 0 ? to : undefined);
}

export function sendLSCGCommandBeep(target: number, commandName: LSCGCommandName | LSCGExtensionCommandName, commandArgs: {name: string, value: any}[] = []) {
	sendLSCGBeep(target, <LSCGMessageModel>{
		IsLSCG: true,
		type: "command",
		reply: false,
		settings: null,
		target: target ?? -1,
		version: LSCG_VERSION,
		command: {
			name: commandName,
			args: commandArgs,
		},
	});
}

/**
 * Escapes text for use as HTML element content (not attribute values: quotes are left alone). Anything that can come
 * from another player (names, craft names, synced settings, pasted codes) must pass through this before it goes into
 * HTML: LSCG_SendLocal with escapeText false, or any other HTML string.
 */
export function escapeHtml(value: unknown): string {
	const text = document.createTextNode(String(value ?? ""));
	const p = document.createElement("p");
	p.appendChild(text);
	return p.innerHTML;
}

export function LSCG_SendLocal(msg: string, escapeText: boolean = true, timeout?: number | undefined) {
	const bgColor = (Player.ChatSettings!.ColorTheme!.indexOf("Light") > -1) ? "#D7F6E9" : "#23523E";
	const escapedMsg = escapeText ? escapeHtml(msg) : msg;
	const text = `<div style='background-color:${bgColor};border:1px solid rgba(127,127,127,0.35);border-radius:3px;padding:1px 4px;font-size:0.85em;font-style:italic;opacity:0.75;'>${escapedMsg}</div>`;
	ChatRoomSendLocal(text, timeout);
}

export interface LocalPromptButton {
	label: string;
	color: string;
	onClick: () => void;
}

let localPromptCounter = 0;
/**
 * Sends a local message with buttons. Clicking any button (or the timeout) removes them all,
 * so each prompt resolves exactly once. Ids are unique per prompt so overlapping prompts don't collide.
 */
export function LSCG_SendLocalPrompt(text: string, buttons: LocalPromptButton[], timeout: number, onTimeout?: () => void) {
	const promptId = `lscg-prompt-${++localPromptCounter}`;
	const buttonHtml = buttons.map((b, i) =>
		`<button style="background-color:${b.color};border-radius:5px;margin:5px" id="${promptId}-${i}">${escapeHtml(b.label)}</button>`,
	).join("");
	LSCG_SendLocal(`<span>${escapeHtml(text)}</span>${buttonHtml}`, false, timeout);

	const elements = buttons.map((_, i) => document.getElementById(`${promptId}-${i}`));
	const close = () => {
		clearTimeout(timer);
		elements.forEach(ele => ele?.remove());
	};
	const timer = setTimeout(() => {
		close();
		onTimeout?.();
	}, timeout);
	elements.forEach((ele, i) => ele?.addEventListener("click", () => {
		close();
		buttons[i].onClick();
	}));
}

export function excludeParentheticalContent(msg: string): string {
	let result = "";
	let Par = false;
	if (msg == null) msg = "";
	for (let i = 0; i < msg.length; i++) {
		const char = msg.charAt(i);
		if (char == "(" || char == "（") Par = true;
		if (!Par)
			result += char;
		if (char == ")" || char == "）") Par = false;
	}
	return result;
}

/** The conditions we hold for a character. There are none to read for a player whose settings we hold only in part (the first change from
 *  them arrives before the rest has come back to us) or who runs a version from before conditions; either way nothing of theirs is in effect. */
export function statesOf(C: Character | null | undefined): StateConfig[] {
	return (C as OtherCharacter | PlayerCharacter | null | undefined)?.LSCG?.StateModule?.states ?? [];
}

export function stateOf(C: Character | null | undefined, type: LSCGState): StateConfig | undefined {
	return statesOf(C).find(state => state.type === type);
}

export function IsIncapacitated(C?: OtherCharacter | PlayerCharacter): boolean {
	if (!C)
		C = Player;
	let hypnotized = false;
	let asleep = false;
	let paralyzed = false;
	if (C.LSCG && !!C.LSCG.StateModule) {
		hypnotized = stateOf(C, "hypnotized")?.active ?? false;
		asleep = stateOf(C, "asleep")?.active ?? false;
		paralyzed = stateOf(C, "frozen")?.active ?? false;
	}
	else if (C.LSCG && !!C.LSCG.HypnoModule) { // LEGACY HANDLING
		hypnotized = ((C.LSCG.HypnoModule as any).hypnotized ?? false) || ((C.LSCG.InjectorModule as any)?.brainwashed ?? false);
		asleep = (C.LSCG.InjectorModule as any)?.asleep ?? false;
	}
	return hypnotized || asleep || paralyzed;
}

export function GetMetadata(data: ServerChatRoomMessage): LSCGChatRoomMessageMetadata | undefined {
	let sender = getCharacter(data.Sender ?? -1);
	if (!sender)
		sender = Player; // No sender usually means we're actively sending it..
	if (!ChatRoomData) // Some weird race condition maybe where the ChatRoomData hasn't loaded yet?
		return undefined;

	return ChatRoomMessageRunExtractors(data, sender).metadata;
}

export function GetTargetCharacter(data: ServerChatRoomMessage): number | undefined {
	return GetMetadata(data)?.TargetMemberNumber;
}

export function GetActivityName(data: ServerChatRoomMessage): string | undefined {
	return GetMetadata(data)?.ActivityName;
}

export function GetDelimitedList(source: string, delimiter: string = ","): string[] {
	const phraseRegex = new RegExp(`(?:^|${delimiter})\\s*(?:"([^"]*)"|([^${delimiter}]*))`, "g");
	let match: RegExpExecArray | null;
	const result: string[] = [];
	// A leading delimiter gives an empty match at index 0, which never advances lastIndex and loops forever.
	const list = source?.replace(new RegExp(`^(?:\\s*${delimiter})+`), "");
	while(!!list && (match = phraseRegex.exec(list)) !== null) {
		const [, quoted, unquoted] = match;
		const value = (quoted !== undefined ? trim(quoted.trim(), "\"") : unquoted.trim());
		if (value)
			result.push(value.toLocaleLowerCase());
	}
	return result;
}

export function GetActivityEntry(actName: string, grpName: string): ActivityEntryModel | undefined {
	if (!Player.LSCG?.ActivityModule)
		return;
	return Player.LSCG.ActivityModule.activities.find(a => a.name == actName && a.group == grpName);
}

export function GetActivityEntryFromContent(content: string): ActivityEntryModel | undefined {
	// ex: ChatOther-ItemNose-Pet
	const result = /Chat(Other|Self)-(\S+)-(\S+)/mi.exec(content);
	if (result) {
		return GetActivityEntry(result[3], result[2]);
	}
	return;
}

export function IsActivityAllowed(activity: ActivityEntryModel, sender: Character) {
	if (!sender || !activity)
		return false;
	if (!!activity.allowedMemberIds && activity.allowedMemberIds.length > 0 && activity.allowedMemberIds.indexOf(sender.MemberNumber ?? -1) > -1)
		return true;
	else if (!activity.allowedMemberIds || activity.allowedMemberIds.length == 0)
		return isAllowedMember(sender);
	else return false;
}

export function BC_ItemToItemBundle(item: Item): ItemBundle {
	return ServerBundledItemFromAppearanceItem(item);
}

export function BC_ItemsToItemBundles(items: Item[]): ItemBundle[] {
	return items.filter(i => !!i).map(i => BC_ItemToItemBundle(i));
}

// Stolen Utils from BCX >.>

export function smartGetAssetGroup(item: Item | Asset | AssetGroup | AssetGroupName): AssetGroup | undefined {
	const group = AssetGroup.includes(item as AssetGroup) ? item as AssetGroup : Asset.includes(item as Asset) ? (item as Asset).Group : isObject(item) ? (item as Item).Asset.Group : AssetGroup.find(a => a.Name == item);
	if (!group || !AssetGroup.includes(group)) {
		console.warn(`Failed to convert item to group: ${group}`);
		return undefined;
	}
	return group;
}

export function isProtectedFromRemoval(item: Item | Asset | AssetGroup | AssetGroupName) {
	const group = smartGetAssetGroup(item);
	return group?.Name === "BodyStyle";
}

/** Whether a worn item falls under a strip level (bit flags of clothes / underwear / cosplay), as used by cursed items. */
export function matchesStripLevel(item: Item, level: StripLevel): boolean {
	return !isProtectedFromRemoval(item) &&
		((isCloth(item, false, false) && !!(level & StripLevel.CLOTHES)) ||
		(isCosplay(item) && !!(level & StripLevel.COSPLAY)) ||
		(isUnderwear(item) && !!(level & StripLevel.UNDERWEAR)));
}

export function isDrawingOverridable(item: Item | Asset | AssetGroup | AssetGroupName): boolean {
	const group = smartGetAssetGroup(item);
	return isBind(item) || isCloth(item, true, true) ||
		includes(group?.Name?.toLocaleLowerCase(), "markings");
}

export function isAppearance(item: Item | Asset | AssetGroup | AssetGroupName): boolean {
	const group = smartGetAssetGroup(item);
	return !!group?.IsAppearance();
}

export function isCloth(item: Item | Asset | AssetGroup | AssetGroupName, allowCosplay: boolean = false, includeUnderwear: boolean = true): boolean {
	const group = smartGetAssetGroup(item);
	if (!includeUnderwear && group?.Underwear) return false;
	if (!allowCosplay && group?.BodyCosplay) return false;
	return !!group?.IsAppearance() && group?.AllowNone && group?.Clothing;
}

export function isUnderwear(item: Item | Asset | AssetGroup | AssetGroupName): boolean {
	const group = smartGetAssetGroup(item);
	return !!group?.IsAppearance() && group?.AllowNone && group?.Clothing && group?.Underwear;
}

export function isCosplay(item: Item | Asset | AssetGroup | AssetGroupName): boolean {
	const group = smartGetAssetGroup(item);
	return !!group?.IsAppearance() && group?.AllowNone && group?.Clothing && group?.BodyCosplay;
}

export function isBody(item: Item | Asset | AssetGroup | AssetGroupName): boolean {
	const group = smartGetAssetGroup(item);
	return !!group?.IsAppearance() && (!group?.Clothing || group?.Name == "EyeShadow") && group?.Name != "Pronouns";
}

export function isBind(item: Item | Asset | AssetGroup | AssetGroupName, excludeSlots: AssetGroupName[] = ["ItemNeck", "ItemNeckAccessories", "ItemNeckRestraints"]): boolean {
	const group = smartGetAssetGroup(item);
	if (group?.Category !== "Item" || group?.BodyCosplay) return false;
	return !excludeSlots.includes(group?.Name);
}

export function isHair(item: Item | Asset | AssetGroup | AssetGroupName) {
	const group = smartGetAssetGroup(item);
	const targetGroups = [
		"HairBack",
		"HairFront",
		"Eyebrows",
	];
	return !!group?.IsAppearance() && targetGroups.indexOf(group?.Name) > -1;
}

export function isSkin(item: Item | Asset | AssetGroup | AssetGroupName) {
	const group = smartGetAssetGroup(item);
	const targetGroups = [
		"EyeShadow",
		"Jewelry",
		"BodyUpper",
		"BodyLower",
		"Mouth",
	];
	return !!group?.IsAppearance() && targetGroups.indexOf(group?.Name) > -1;
}

export function isPronouns(item: Item | Asset | AssetGroup | AssetGroupName) {
	const group = smartGetAssetGroup(item);
	const targetGroups = [
		"Pronouns",
	];
	return !!group?.IsAppearance() && targetGroups.indexOf(group?.Name) > -1;
}

export function isGenitals(item: Item | Asset | AssetGroup | AssetGroupName) {
	const group = smartGetAssetGroup(item);
	const targetGroups = [
		"Pussy",
	];
	return !!group?.IsAppearance() && targetGroups.indexOf(group?.Name) > -1;
}

export function GetItemName(item: Item) {
	return item.Craft?.Name ?? item.Asset.Description.toLocaleLowerCase();
}

export function GetHandheldItemNameAndDescriptionConcat(C?: Character | null): string | undefined {
	if (!C)
		C = Player;

	const asset = InventoryGet(C, "ItemHandheld");
	return GetItemNameAndDescriptionConcat(asset);
}

export function GetCraftingNameAndDescriptionConcat(item: CraftingItemSelected | null): string | undefined {
	if (!item) return;
	const name = item.Name;
	const description = typeof CraftingDescription === "undefined" ? item.Description : CraftingDescription.Decode(item.Description);
	return name + " | " + description;
}

export function GetItemNameAndDescriptionConcat(item: Item | ItemBundle | null): string | undefined {
	if (!item || !item.Craft)
		return;

	const name = item.Craft.Name;
	const description = CraftingDescription.Decode(item.Craft.Description);
	return name + " | " + description;
}

export function mouseTooltip(msg: string, x?: number, y?: number, maxX?: number, maxY?: number) {
	const prevAlign = MainCanvas.textAlign;
	const prevFont = MainCanvas.font;
	const pad = 5;
	MainCanvas.textAlign = "left";
	MainCanvas.font = "16px Arial, sans-serif";
	const size = MainCanvas.measureText(msg);
	const width = size.actualBoundingBoxRight - size.actualBoundingBoxLeft + 2 * pad;
	const TextX = Math.max(0, Math.min(maxX ?? 1000, (x ?? MouseX) + width)) - width;
	const TextY = Math.max(0, Math.min(maxY ?? 1000, y ?? MouseY));
	DrawRect(TextX - pad + 3, TextY - size.actualBoundingBoxAscent - pad + 3, width, size.actualBoundingBoxDescent + size.actualBoundingBoxAscent + 2 * pad, "rgba(0, 0, 0, .7)");
	DrawRect(TextX - pad, TextY - size.actualBoundingBoxAscent - pad, width, size.actualBoundingBoxDescent + size.actualBoundingBoxAscent + 2 * pad, "#D7F6E9");
	DrawTextFit(msg, TextX, TextY, size.width, "Black");
	MainCanvas.textAlign = prevAlign;
	MainCanvas.font = prevFont;
}

export function toItemBundle(item: Item, character: Character | undefined): ItemBundle {
    const asset = AssetGet(character?.AssetFamily ?? "Female3DCG", item.Asset.Group.Name, item.Asset.Name);
    if (asset == null) {
        throw new Error(`Unknown asset: ${item.Asset.Group.Name}${item.Asset.Name}`);
    }
    return ServerBundledItemFromAppearanceItem(item);
}

export function fromItemBundle(bundle: ItemBundle): Item | null {
	return ServerBundledItemToAppearanceItem("Female3DCG", bundle);
}

export interface SizeReport {
    type: string;
    sizeBytes: number;
    value?: any; // Only populated for smaller primitives to aid debugging
    children?: Record<string, SizeReport>; // Breakdown of arrays/objects
}

const utf8Encoder = new TextEncoder();

/**
 * Recursively calculates the size of a JavaScript value.
 * @param data The data to measure
 * @param visited A WeakSet to keep track of objects and prevent infinite circular loops
 */
function buildSizeTree(data: any, visited: WeakSet<any> = new WeakSet()): SizeReport {
    // 1. Handle Null/Undefined
    if (data === null) return { type: "null", sizeBytes: 0, value: "null" };
    if (data === undefined) return { type: "undefined", sizeBytes: 0, value: "undefined" };

    const type = typeof data;

    // 2. Handle Primitives
    if (type === "string") {
        return { type, sizeBytes: utf8Encoder.encode(data).byteLength, value: data.length < 64 ? data : undefined };
    }
    if (type === "number") {
        return { type, sizeBytes: 8, value: data };
    }
    if (type === "boolean") {
        return { type, sizeBytes: 4, value: data };
    }
    if (type === "symbol") {
        return { type, sizeBytes: data.toString().length * 2 };
    }

    // 3. Handle Objects and Arrays
    if (type === "object") {
        if (visited.has(data)) {
            return { type: "circular_reference", sizeBytes: 0, value: "[Circular]" };
        }
        visited.add(data);

        const isArray = Array.isArray(data);
        let totalSizeBytes = 0;
        const childrenMap: Record<string, SizeReport> = {};

        for (const key of Object.keys(data)) {
            const childReport = buildSizeTree(data[key], visited);
            const keySizeBytes = isArray ? 0 : utf8Encoder.encode(key).byteLength;
            totalSizeBytes += keySizeBytes + childReport.sizeBytes;
            childrenMap[key] = childReport;
        }

        // Sort children by size descending so the biggest items are at the top
        const sortedChildren: Record<string, SizeReport> = {};
        Object.entries(childrenMap)
            .sort((a, b) => b[1].sizeBytes - a[1].sizeBytes)
            .forEach(([k, v]) => {
                sortedChildren[k] = v;
            });

        return {
            type: isArray ? "array" : "object",
            sizeBytes: totalSizeBytes,
            children: sortedChildren,
        };
    }

    // Fallback for functions, etc.
    return { type, sizeBytes: 0 };
}

/**
 * Generates an inclusive size report of a JS object/array and optionally logs it.
 */
export function GetDataSizeReport(data: any, log: boolean = true): SizeReport {
    const report = buildSizeTree(data);

    if (log) {
        // Log formatted JSON with 2-space indentation for easy reading
        console.log(JSON.stringify(report, null, 2));
    }

    return report;
}

export function stringIsCompressedItemBundleArray(str: string): boolean {
	try {
		return Array.isArray(parseFromBase64(str));
	}
	catch {
		return false;
	}
}

export function GetConfiguredItemBundlesFromOutfitKey(key: string, filter: (item: ItemBundle) => boolean): ItemBundle[] {
	const outfits = getModule<OutfitCollectionModule>("OutfitCollectionModule")?.data;
	let items = outfits.GetOutfitBundle(key);
	if (!items || items.length <= 0) {
		if (stringIsCompressedItemBundleArray(key)) {
			items = parseFromBase64<ItemBundle[]>(key) ?? [];
		} else if (CommonIsNumeric(key) && !!Player.Wardrobe) {
			const ix = parseInt(key);
			if (ix >= 0 && ix < Player.Wardrobe.length)
				items = Player.Wardrobe[ix] ?? [];
		} else if (key.length <= 70 && typeof mbs !== "undefined") {
			items = mbs.wheelOutfits.getByName(key)?.items ?? [];
		}
	}

	return items.filter(item => filter(item));
}

export function forceOrgasm() {
	if (Player.ArousalSettings) Player.ArousalSettings.Progress = 100;
	ActivityOrgasmPrepare(Player);
}

export function getActivities(overrideGroup: AssetGroup | undefined = undefined, isSelf: boolean): Activity[] {
	if (!Player.FocusGroup && !overrideGroup)
		return [];
	else {
		const focusGroup = overrideGroup ?? Player.FocusGroup;
		if (!focusGroup)
			return [];
		return AssetActivitiesForGroup("Female3DCG", focusGroup.Name, "any").filter(a => activityHasDictionaryText(getActivityLabelTag(a, focusGroup!, isSelf)));
	}
}

export function getActivityLabelTag(activity: Activity, group: AssetGroup, isSelf: boolean) {
	let groupName = group.Name as string;
	if (Player.HasPenis()) {
		if (groupName == "ItemVulva") groupName = "ItemPenis";
		if (groupName == "ItemVulvaPiercings") groupName = "ItemGlans";
	}
	const who = isSelf ? "Self" : "Other";

	return `Label-Chat${who}-${groupName}-${activity.Name}`;
}

export function getActivityLabel(activity: Activity, group: AssetGroup, isSelf: boolean) {
	if (!activity)
		return "ACTIVITY NOT FOUND";
	
	const tag = getActivityLabelTag(activity, group, isSelf);

	return ActivityDictionaryText(tag);
}

export function activityHasDictionaryText(KeyWord: string) {
	const textCache = ActivityDictionaryLoad();
	if (!textCache.loaded)
		return;
	return textCache.cache[KeyWord] !== undefined;
}

export function getZoneColor(groupName: string, hasConfiguration: boolean): string {
	return hasConfiguration ? "#00FF0044" : "#80808044";
}

export function htmlToElement(html: string): HTMLElement | ChildNode | null {
	const template = document.createElement("template");
	html = html.trim();
	template.innerHTML = html;
	return template.content.firstChild;
}

export function getDominance(C: Character) {
	return C.Reputation.find(r => r.Type == "Dominant")?.Value ?? 0;
};

export function capitalizeFirstLetter(val: string) {
    return String(val).charAt(0).toUpperCase() + String(val).slice(1);
}

export function HasLockKey(acting: number | undefined, acted: Character, Item: Item | undefined) {
	if (!Item) return false;
	if (InventoryGetItemProperty(Item, "SelfUnlock") == false && acted.IsPlayer()) return false;
	if (acted.IsOwnedByMemberNumber(acting ?? acted.MemberNumber ?? 0) && Item.Asset.Enable) return true;
	const lock = InventoryGetLock(Item);
	if (lock && lock.Asset.FamilyOnly && Item.Asset.Enable && LogQuery("BlockFamilyKey", "OwnerRule")) return false;
	if (acted.IsLoverOfPlayer() && InventoryAvailable(Player, "LoversPadlockKey", "ItemMisc") && Item.Asset.Enable && Item.Property && Item.Property.LockedBy && !Item.Property.LockedBy.startsWith("Owner")) return true;
	if (lock && lock.Asset.ExclusiveUnlock) {
		// Locks with exclusive access (intricate, high-sec)
		const allowedMembers = CommonConvertStringToArray(Item.Property?.MemberNumberListKeys ?? "");
		// High-sec, check if we're in the keyholder list
		if (Item.Property?.MemberNumberListKeys != null) return allowedMembers.includes(acting ?? 0);
		// Intricate, check that we added that lock
		if (Item.Property?.LockMemberNumber == acting) return true;
	}
	let UnlockName = /** @type {EffectName} */("Unlock" + Item.Asset.Name);
	if ((Item.Property != null) && (Item.Property.LockedBy != null))
		UnlockName = /** @type {EffectName} */("Unlock" + Item.Property.LockedBy);

	const key = Asset.find(a => InventoryItemHasEffect(AppearanceItem.fromAsset(a), UnlockName as EffectName));
	if (key) {
		if (lock != null) {
			if (lock.Asset.LoverOnly && !acted.IsLoverOfMemberNumber(acting ?? 0)) return false;
			if (lock.Asset.OwnerOnly && !acted.IsOwnedByMemberNumber(acting ?? 0)) return false;
			if (lock.Asset.FamilyOnly && !acted.IsInFamilyOfMemberNumber(acting ?? 0)) return false;
			return true;
		} else {
			return true;
		}
	}
	return false;
}

export function CanApplyLock(C: Character, acting: MemberNumber | undefined, lock: Item): boolean {
	const asset = lock.Asset;
	const selfBondage = C.IsPlayer() && Player.MemberNumber == acting;
	if (!asset.Enable) return false;
	if (asset.OwnerOnly && !C.IsOwnedByMemberNumber(acting ?? 0))
		if (!selfBondage || !C.IsOwned() || (selfBondage && LogQuery("BlockOwnerLockSelf", "OwnerRule")))
			return false;
	if (asset.LoverOnly && !C.IsLoverOfMemberNumber(acting ?? 0)) {
		if (!asset.IsLock || C.GetLoversNumbers(true).length == 0) return false;
		if (selfBondage) {
			if (LogQuery("BlockLoverLockSelf", "LoverRule")) return false;
		}
		else if (!C.IsOwnedByMemberNumber(acting ?? 0) || LogQueryRemote(C, "BlockLoverLockOwner", "LoverRule")) return false;
	}
	if (asset.FamilyOnly && asset.IsLock && (selfBondage) && LogQuery("BlockOwnerLockSelf", "OwnerRule")) return false;
	if (asset.FamilyOnly && (!selfBondage) && !C.IsInFamilyOfMemberNumber(acting ?? 0)) return false;
	if (asset.FamilyOnly && asset.IsLock && !selfBondage && C.IsOwner()) return false;
	if (asset.FamilyOnly && asset.IsLock && selfBondage && (C.IsOwned() === false)) return false;
	return true;
}

/** Items {@link ApplyItem} refuses to replace. */
const blockedRemovals = ["ClubSlaveCollar", "SlaveCollar"];

/** Whether {@link RemoveItem} would actually remove this item; callers that retry until removed must check this first. */
export function CanRemoveItem(item: Item, acting: number | undefined, C: Character = Player): boolean {
	if (isCosplay(item) && !canChangeCosplay(acting, C)) return false;
	if (isProtectedFromRemoval(item)) return false;
	return CanUnlock(acting, C, item) || item.Asset.Group.IsAppearance();
}

/** Whether {@link ApplyItem} with replace=true can put something in place of this worn item. */
export function CanReplaceItem(item: Item, acting: number | undefined, C: Character = Player): boolean {
	return !includes(blockedRemovals, item.Asset.Name) && CanRemoveItem(item, acting, C);
}

export function RemoveItem(item: Item, acting: number | undefined, C?: Character) {
	if (!C) C = Player;
	if (CanRemoveItem(item, acting, C)) InventoryRemove(C, item.Asset.Group.Name, false);
}

/** BC replaced the single `Craft.Property` with an `Effects` map and now logs an error for any crafted item that still has
 *  `Property` (e.g. from outfit codes saved before the change). Migrate the same way BC does before handing it over. */
function migrateLegacyCraft<T extends object>(craft: T | undefined): T | undefined {
	const legacy = craft as { Property?: CraftingPropertyType; Effects?: Partial<Record<CraftingPropertyType, number>> } | undefined;
	if (!legacy || legacy.Property === undefined) return craft;
	const { Property, ...rest } = legacy;
	if (Property !== "Normal" && CraftingPropertyMap.has(Property) && !rest.Effects?.[Property])
		rest.Effects = { ...(rest.Effects ?? {}), [Property]: 1 };
	return rest as T;
}

/** Puts an outfit on `C`: first strips what `strip` asks for, then wears the outfit's clothes and/or restraints
 *  (per `option`) over whatever is in their slots. What the player may not remove, or may not wear, is left alone, so a
 *  preview copy of the player ends up exactly as the real thing would. */
export function WearOutfit(C: Character, items: ItemBundle[], option: OutfitOption, strip: StripLevel) {
	const me = Player.MemberNumber;
	const permit = (group: AssetGroupName) => { const worn = InventoryGet(Player, group); return !worn || CanRemoveItem(worn, me, Player); };
	const wanted = (asset: Asset) => (option !== OutfitOption.binds_only && isCloth(asset)) || (option !== OutfitOption.clothes_only && isBind(asset));

	C.Appearance.filter(item => matchesStripLevel(item, strip) && permit(item.Asset.Group.Name))
		.forEach(item => InventoryRemove(C, item.Asset.Group.Name, false));
	for (const bundle of items) {
		const asset = AssetGet(C.AssetFamily, bundle.Group, bundle.Name);
		if (!asset || !wanted(asset) || !permit(bundle.Group)) continue;
		if (InventoryBlockedOrLimited(Player, AppearanceItem.fromAsset(asset)) || !InventoryChatRoomAllow(asset.Category ?? [])) continue;
		ApplyItem(bundle, me, true, true, C);
	}
}

export function ApplyItem(item: ItemBundle, acting: number | undefined, replace: boolean = true, locksafe: boolean = true, C?: Character): Item | undefined {
	if (!C) C = Player;
	const existing = InventoryGet(C, item.Group);
	if (existing) {
		if (replace && !includes(blockedRemovals, existing.Asset.Name)) RemoveItem(existing, acting, C);
		else return;
	}
	const newItem = InventoryWear(C, item.Name, item.Group, item.Color, item.Difficulty, acting, migrateLegacyCraft(item.Craft), false);
	if (newItem) {
		// A bundle's Difficulty is the finished value, but wearing adds the asset's own difficulty (and a craft's factor and
		// Secure/Loose effects) on top again, so it would grow every time the bundle is applied
		if (item.Difficulty !== undefined)
			newItem.Difficulty = item.Difficulty;
		// ItemPropertiesDecompress merges into the item's own Property with those values winning, and wearing has already
		// filled that with the asset's defaults (and the craft's), which would override the bundle's options. So decompress
		// onto a clean item like BC's own ServerBundledItemToAppearanceItem does, when the bundle has properties to restore
		if (item.Property) newItem.Property = {};
		newItem.Property = ItemPropertiesDecompress(newItem, item.Property);
		if ((<any>C).LSCG?.GlobalModule?.blockDOGS && (<any>newItem.Property)?.["Name"] == "DeviousPadlock") // REMOVE DOGS LOCKS ON APPLY
			delete (<any>newItem.Property)["Name"];
		const lock = InventoryGetLock(newItem);
		if (!!lock && locksafe && (!InventoryDoesItemAllowLock(newItem) || !CanApplyLock(C, acting, lock))) {
			InventoryUnlock(C, newItem, false);
		}
	}
	return newItem ?? undefined;
}

export function canChangeCosplay(acting: number | undefined, C: Character): boolean {
	return C.OnlineSharedSettings?.BlockBodyCosplay !== true || acting == C.MemberNumber;
}

export function getBCXData(): any {
	try {
		return parseFromBase64(Player.ExtensionSettings.BCX.split(":")[1]);
	}
	catch (e) { return undefined; }
}

export function getBCXActiveCurseSlots(): AssetGroupName[] {
	const bcxCurses = getBCXData()?.conditions?.curses?.conditions;
	if (!bcxCurses) return [];
	return (Object.keys(bcxCurses).filter(key => bcxCurses[key]?.active ?? false)) as AssetGroupName[];
}

export function StripCharacterNoRedraw(C: Character) {
	C.Appearance = C.Appearance.filter(({ Asset: { Group } }) => {
		// Appearance or mandatory groups stay
		if (!Group.IsAppearance() || !Group.AllowNone)
			return true;

		return false;
	});
}

/** Ids (before CopyCharacter's "LSCG-" prefix) of the temporary characters the outfit editor previews and edits. */
export const OUTFIT_PREVIEW_ID = "LSCGOutfitsCollection";
export const OUTFIT_CREATOR_ID = "OutfitCreator";
export const OUTFIT_APPLY_ID = "OutfitApply";

/** Whether `C` is one of the outfit editor's temporary characters rather than someone in the room. */
export function isOutfitEditorCharacter(C: Character | null | undefined): boolean {
    return [OUTFIT_PREVIEW_ID, OUTFIT_CREATOR_ID, OUTFIT_APPLY_ID].some(id => String(C?.CharacterID).startsWith(`LSCG-${id}-`));
}

export function CopyCharacter(C: Character, id: string, strip: boolean = true, removeItems: boolean = true): Character {
	const newCharacter = CharacterLoadSimple(`LSCG-${id || C.ID}`);
	newCharacter.Name = C.Name;
	newCharacter.Nickname = C.Nickname;
	newCharacter.ArousalSettings = structuredClone(C.ArousalSettings);

	newCharacter.Appearance = AppearanceItemParse(CharacterAppearanceStringify(C));
	if (strip) StripCharacterNoRedraw(newCharacter);
	if (removeItems) CharacterReleaseTotal(newCharacter, false);

	return newCharacter;
}

/**
 * Checks whether the player is able to unlock the provided item on the provided character
 * @param {Character} acted - The character on whom the item is equipped
 * @param {Item} Item - The item that should be unlocked
 * @returns {boolean} - Returns true, if the player can unlock the given item, false otherwise
 */
export function CanUnlock(acting: number | undefined, acted: Character, Item: Item | undefined) {
	if (!Item) return false;
	if (!InventoryGetLock(Item)) return true; // Always return true if item is not actually locked
	if ((!acted.IsPlayer()) && !acted.CanInteract()) return false;
	if ((Item != null) && (Item.Property != null) && (Item.Property.LockedBy === "ExclusivePadlock")) return (!acted.IsPlayer());
	if (LogQuery("KeyDeposit", "Cell")) return false;
	if ((Item != null) && (Item.Asset != null) && (Item.Asset.OwnerOnly == true)) return Item.Asset.Enable && acted.IsOwnedByPlayer();
	if ((Item != null) && (Item.Asset != null) && (Item.Asset.LoverOnly == true)) return Item.Asset.Enable && acted.IsLoverOfPlayer();
	if ((Item != null) && (Item.Asset != null) && (Item.Asset.FamilyOnly == true)) return Item.Asset.Enable && acted.IsFamilyOfPlayer();
	return HasLockKey(acting, acted, Item);
}

const textureCache: Record<number, CanvasPattern | null> = { 1: null, 2: null, 3: null };
let isInitialized = false;

/**
 * Generates three distinct fabric patterns based on level intensity.
 */
function generateTextures(ctx: CanvasRenderingContext2D): void {
    const configs = {
        1: { density: 1000, size: [2, 1], alpha: 0.5, color: 0 },
        2: { density: 3000, size: [3, 1], alpha: 0.4, color: 10 },
        3: { density: 6000, size: [4, 1.5], alpha: 0.35, color: 5 },
    };

    for (const [lvl, conf] of Object.entries(configs)) {
        const level = parseInt(lvl);
        const tCanvas = document.createElement("canvas");
        tCanvas.width = 256;
        tCanvas.height = 256;
        const tCtx = tCanvas.getContext("2d")!;

        for (let i = 0; i < conf.density; i++) {
            const x = Math.random() * tCanvas.width;
            const y = Math.random() * tCanvas.height;
            const c = conf.color;
            tCtx.fillStyle = `rgba(${c}, ${c}, ${c}, ${Math.random() * conf.alpha})`;
            tCtx.fillRect(x, y, conf.size[0], conf.size[1]);
        }
        textureCache[level] = ctx.createPattern(tCanvas, "repeat");
    }
    isInitialized = true;
}

/**
 * Draws a "blindfold" fabric effect over the left half of the canvas.
 * @param level - Intensity 1-3 (0 for off)
 * @param ctx - The Canvas 2D Rendering Context
 */
export function drawBlindfold(level: number, ctx: CanvasRenderingContext2D): void {
    if (level <= 0) return;
    if (!isInitialized) generateTextures(ctx);

    const gameWidth = ctx.canvas.width / 2;
    const gameHeight = ctx.canvas.height;

    // Safety check for levels outside 1-3
    const safeLevel = Math.min(Math.max(Math.round(level), 1), 3);
    const pattern = textureCache[safeLevel];
    if (!pattern) return;

    ctx.save();

    // 1. Clip to the left half (Game Area)
    ctx.beginPath();
    ctx.rect(0, 0, gameWidth, gameHeight);
    ctx.clip();

    // 2. Background Dimming
    const baseAlpha = [0, 0.15, 0.45, 0.70][safeLevel];
    ctx.fillStyle = `rgba(0, 0, 0, ${baseAlpha})`;
    ctx.fillRect(0, 0, gameWidth, gameHeight);

    // 3. Smooth Oscillation (Subtle "Fabric Sway")
    const time = Date.now() * 0.002;
    const driftX = Math.sin(time) * (safeLevel * 2);
    const driftY = Math.cos(time * 0.7) * (safeLevel * 1.5);

    ctx.translate(driftX, driftY);
    ctx.fillStyle = pattern;

    // Fill with slight padding to prevent edges showing during sway
    ctx.fillRect(-20, -20, gameWidth + 40, gameHeight + 40);

    // 4. Level 3 Extra Occlusion (Static overlay)
    if (safeLevel === 3) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        // Re-establish clip after transform reset
        ctx.beginPath();
        ctx.rect(0, 0, gameWidth, gameHeight);
        ctx.clip();

        ctx.globalAlpha = 0.5;
        ctx.fillRect(0, 0, gameWidth, gameHeight);
    }

    ctx.restore();
}

export function ApplyBundleToCharacter(C: Character, bundle: AppearanceBundle) {
		const completeBundle = ServerAppearanceBundle(C.Appearance);
		bundle.forEach(item => {
			const ix = completeBundle.findIndex(i => i.Group == item.Group);
			if (ix > -1) {
				completeBundle.splice(ix, 1);
			}
			completeBundle.push(item);
		});
		ServerAppearanceLoadFromBundle(C, "Female3DCG", completeBundle, undefined);
	}

// ICONS
export const ICONS = Object.freeze({
	TONGUE: "data:image/svg+xml;base64,PD94bWwgdmVyc2lvbj0iMS4wIiBlbmNvZGluZz0idXRmLTgiPz48c3ZnIHZlcnNpb249IjEuMSIgaWQ9IkxheWVyXzEiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyIgeG1sbnM6eGxpbms9Imh0dHA6Ly93d3cudzMub3JnLzE5OTkveGxpbmsiIHg9IjBweCIgeT0iMHB4IiB2aWV3Qm94PSIwIDAgMTIyLjg4IDk3LjI1IiBzdHlsZT0iZW5hYmxlLWJhY2tncm91bmQ6bmV3IDAgMCAxMjIuODggOTcuMjUiIHhtbDpzcGFjZT0icHJlc2VydmUiPjxnPjxwYXRoIGQ9Ik0xMjEuOTksMjEuNzNjMC44OCwwLjUzLDEuMTUsMS42OCwwLjYyLDIuNTVjLTAuNCwwLjY2LTEuMTUsMC45OC0xLjg3LDAuODdMOTYuMiwzNi43NmwtMC4wMywwLjAyIGMtMC4xOSw0LjQxLTAuNDYsOS4yMy0wLjk5LDE0LjE1Yy0wLjU0LDUuMDUtMS4zNCwxMC4yMi0yLjYsMTUuMThjLTIuMTQsOC40My02LjEzLDE3LjEzLTEyLjI5LDIzLjE3IGMtNS4xMiw1LjAxLTExLjY5LDguMi0xOS45LDcuOTdjLTMuNjUtMC4xMS03LjI4LTEtMTAuNzItMi42OGMtMy4zLTEuNjItNi40Mi0zLjk2LTkuMi03LjA1QzI5LjksNzUuODQsMjguMjksNTcuNzksMjYuODYsNDEuNzYgYy0wLjE0LTEuNTMtMC4yNy0zLjA1LTAuNDItNC41OEwxLjEyLDI0LjE1QzAuNzgsMjQsMC40OCwyMy43NiwwLjI4LDIzLjQyYy0wLjU0LTAuODgtMC4yNi0yLjAyLDAuNjEtMi41NmwyNi4zMy0xNi4yIGMzLjQ5LTIuNDksNi45NC0zLjk1LDEwLjY1LTQuNDVjMy42OS0wLjUsNy41Ny0wLjA1LDExLjk0LDEuMjdjMTEuODUsMy41OSwxMi41OCwzLjQsMjIuOTIsMC43OWMwLjg1LTAuMjEsMS43OC0wLjQ1LDMuMzktMC44NSBjMy43MS0wLjkyLDYuMzUtMS4xMiw5LjA2LTAuNTZjMi42MiwwLjU0LDUuMTMsMS43NSw4LjY3LDMuNjljMC4wNSwwLjAzLDAuMTEsMC4wNSwwLjE2LDAuMDlMMTIxLjk5LDIxLjczTDEyMS45OSwyMS43M3ogTTk2LjI0LDMyLjYzbDIwLjU2LTkuNzNMOTIuMDgsNy43OWwwLDBjLTMuMjMtMS43Ny01LjQ5LTIuODctNy42NC0zLjMxYy0yLjEtMC40My00LjI3LTAuMjUtNy40MywwLjU0IGMtMC44NSwwLjIxLTIuMTYsMC41NC0zLjM3LDAuODVjLTExLjI3LDIuODUtMTIuMDcsMy4wNS0yNC45LTAuODNjLTMuODctMS4xNy03LjI0LTEuNTgtMTAuMzctMS4xNSBjLTMuMDksMC40Mi02LjAyLDEuNjgtOS4wNCwzLjg0Yy0wLjA0LDAuMDMtMC4wNywwLjA1LTAuMTEsMC4wN2wwLDBMNS42NCwyMi4zTDI2LDMyLjc4Yy0wLjE2LTMuMDcsMC4yLTUuODMsMS4wOS04LjI2IGMwLjkyLTIuNTMsMi40LTQuNjksNC40NC02LjQ4YzIuNTYtMi4yNCw1LjQ5LTMuNjEsOC41OS00LjNjMy40NC0wLjc3LDcuMDYtMC42OSwxMC41OS0wLjA3YzEuOTYsMC4zNSwzLjg5LDAuODksNS43OCwxLjYxIGMxLjUsMC41NywyLjk2LDEuMjQsNC4zOSwybDAuMDUsMGMwLjA0LDAsMC4wOCwwLDAuMTIsMGMzLjIyLTIuMDIsNi40OS0zLjM0LDkuODItMy45OGMzLjcyLTAuNzEsNy40OS0wLjU3LDExLjMxLDAuNDMgYzMuNjksMC45Nyw2LjIzLDEuOTQsOC4yNiwzLjYzYzIuMDUsMS43MSwzLjQzLDQuMDQsNC43NCw3LjY4YzAuNTEsMS40MiwwLjgxLDMuMTgsMC45NSw1LjE3Qzk2LjE5LDMwLjk4LDk2LjIyLDMxLjc5LDk2LjI0LDMyLjYzIEw5Ni4yNCwzMi42M3ogTTYzLjQyLDIwLjJWNTguOWMwLDEuMzctMS4xMSwyLjQ4LTIuNDgsMi40OGMtMS4zNywwLTIuNDgtMS4xMS0yLjQ4LTIuNDhWMjAuMjFjLTEuMDgtMC41NS0yLjE3LTEuMDMtMy4yNy0xLjQ1IGMtMS42Ni0wLjYzLTMuMzYtMS4xMS01LjExLTEuNDJjLTMuMTEtMC41NS02LjI0LTAuNjMtOS4xNSwwLjAyYy0yLjUxLDAuNTYtNC44OCwxLjY2LTYuOTUsMy40N2MtMS41NiwxLjM2LTIuNjksMy4wMi0zLjM5LDQuOTUgYy0wLjcyLDEuOTgtMS4wMSw0LjI4LTAuODcsNi45YzAuMjksMi42MywwLjU2LDUuNjUsMC44NCw4Ljc2YzEuMzgsMTUuNDQsMi45MywzMi44MywxMi42NSw0My41OGMyLjQ2LDIuNzMsNS4yLDQuNzksOC4wOCw2LjIgYzIuOTYsMS40NSw2LjA3LDIuMjIsOS4xOSwyLjMxYzcuMDgsMC4yMSwxMi43Ni0yLjU2LDE3LjItNi45YzUuNjMtNS41MSw5LjMtMTMuNTcsMTEuMjktMjEuNDJjMS4yMi00LjgsMS45OS05Ljc5LDIuNTEtMTQuNjcgYzAuNTMtNC45NCwwLjc5LTkuNzMsMC45OC0xNC4wOWMwLjA5LTIuMTUsMC4wOS00LjE3LTAuMDMtNS45NmMtMC4xMi0xLjY5LTAuMzUtMy4xMy0wLjczLTQuMThjLTEuMDctMi45OC0yLjEzLTQuODItMy42My02LjA4IGMtMS41My0xLjI4LTMuNjUtMi4wNy02LjgtMi44OWMtMy4yOC0wLjg2LTYuNS0wLjk5LTkuNjktMC4zOEM2OC44NCwxNy40OCw2Ni4xMiwxOC41Niw2My40MiwyMC4yTDYzLjQyLDIwLjJ6Ii8+PC9nPjwvc3ZnPg==",
	BOUND_GIRL: "data:image/png;base64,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",
	BDSM: "data:image/png;base64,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",
	COLLAR: "data:image/png;base64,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",
	HYPNO: "data:image/png;base64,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",
	HUG: "data:image/png;base64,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",
	PUSSY: "data:image/png;base64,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",
	ASS: "data:image/png;base64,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",
	HOLD_HANDS: "data:image/png;base64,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",
	EAR: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADIAAAAyCAQAAAC0NkA6AAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAACYktHRAD/h4/MvwAAAAlwSFlzAAAOxAAADsQBlSsOGwAAAAd0SU1FB+cGBRIaCN5fgf8AAAQ0SURBVFjDvdhbbFRVFMbxXy/QlpZ7SQEBqySAIiiUS8JFSREViBFF0ASCISAEokYkgEQFgw8YX9SYNDwgAQQVRIxIELmZokFDDEFLhSAgtZReqC1IuZQI9cHDZFqmU6bT8D2tfdaa89977T1rnXO4A0qIITZRG2kSXXfFFTdaGpLmQY8Yopd2kvzrgmKHHXDY+ZaBpBpvjhwXHPWHCtekytJbX52c8rlNSuJNZx+fqvSNKe6SHHY9WTcTrVGqwHSt40HkOuJXk6U2modBNqj2kU7NRTyhyFfuaSKqtbnKfaZzcxDDnGzw02TZck0x2Wg9JIV5JimzSkqsiCw/2isrNG5lvM1Oq3BWqQonbfB42F7MVG1WbIgEK/0lJzTuapUq+71qlPv0l2uJA6qs1iM0iY8d1SsWyFClFoVGPe10xhxt68W0N1uR3SHMACUWxgJZ6KCugd3OFqeMiRg32mlrg71IsNaBBhOJqu76hOzFyk1oNHKGKk8G9hTlBseylpvqo0i+MXpKjOjPkG9TcNL6KTE9UlCi6Hpad319Id9qwyP4a3wrJ0jtOedlxw5JNc4240y1xlBfe0WrW2KOaBtAatXoEOk2yVEhHfSSpwDfW2OJdyR5v0HMPxK0AXXqIhfc6JAUrV0I7LMWuWapQ/LrxaShNohOD0XHkK6ranUMja5Z6bgFDcplL1dVgk46KI4dcl6RwWEpqJJnZFglgKGKlYPeUh2PHVJrt4f1DbuyT6XHwsZZRvrBJTBCpROxQ/hSrdfCCmG5Q4aFjXNl2Q7aetRPKjRLs1RbEZwfeFNBqAFk2Gt7sEdjVXqqeQiSLVZtRWjNc50KFcUZqkwESdY72Pz+SIJlzugXjOaEINkKbQhSN0KFeY3doKk9gTrfSQnNPtNlV5BmuVQrXUOqBYpsaTwZt6MebqgOVnW/YhfR32hvKwTPGGu+c81PFim2yg86RTfHLAfpBgSVrLffbYy9w9fXTNWeC+xZKhpU4zY2Oh7asWbqUSWhJ5FsBT5pUIkXqjI1PkS23+zQBbSz2QkD6vlHKfPubR2fKHpLkf6hOf9tUj1ve3vslxkfIsVeawO7q0J5DfrFfJXGNX2b6AtNkuZiYD+vi3Xqwrw9vWSrffGtA/IcM0Smacp8UO/RlKVKDIwfQX+/KHVMlfXB9t9UD0d92BIIyDbPGyaE1eH/9bJSg1oKElkdHbSuQfpi1DCTmjgSz6o0Nr55vudn6VH8KbbZdUsCG1Xk+dZIj1rwhhthncvxQU7rGOV/nOxFf9oZX7J4SJlpjXpznTM7XgRpdtglI6Kvs332aB8/hPEqLYvQNzPkKTGyJRAkel21VR4I6x6tDLZZeeR3kGhq/LNHKy9YJMNhhSrckGmgHGWW29ZyELjbBGPcq60El5yy2zalsael6Q84idKlSXBVjeuxA+6Y/gOWWgpWIlh55wAAACV0RVh0ZGF0ZTpjcmVhdGUAMjAyMy0wNi0wNVQxODoyNjowOCswMDowMHPwqE0AAAAldEVYdGRhdGU6bW9kaWZ5ADIwMjMtMDYtMDVUMTg6MjY6MDgrMDA6MDACrRDxAAAAKHRFWHRkYXRlOnRpbWVzdGFtcAAyMDIzLTA2LTA1VDE4OjI2OjA4KzAwOjAwVbgxLgAAABl0RVh0U29mdHdhcmUAd3d3Lmlua3NjYXBlLm9yZ5vuPBoAAAAASUVORK5CYII=",
	PINCH: "data:image/png;base64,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",
	INJECTOR: "data:image/png;base64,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",
	REMOTE: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAFoAAABaCAQAAACSoYmJAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAACYktHRAD/h4/MvwAAAAlwSFlzAAAOxAAADsQBlSsOGwAAAAd0SU1FB+cGBhAiD0aV0ycAAAgRSURBVGje1dp7cJXFGcfxT0JQFCKiEAtiBBTwRhRQodKx4gVLSitSbcHi3Y61ZbyMY2vttJbRYmmnaB1GC1FpcFrHP7TVWgUFh45KuZRLEBBboAQJBUNIghBuCds/OL6ec3JOSGhyTvj9lX1398337Lv77PM8uzmyr84GyrFbjRr7m9MhL9vE+J6fOWSvap9YbYnlNjuUbagj6Q4bVKhyQBA02Oh51+qcvkNOtomRp0AnXRTob4hLnOs4e73rGe84mG245qmHYs/bJtitRP9s4zRfuYaYYZfgQ9/INkxLlKfYYkGVH+qQbZjGynWyro5PUVOoVFDnoUTs9vAbxpvpZtcZrsA+NXHmrtY8HX3F5XZamm3MRD1sv3pBEFQodaWOcbWd/FpQZUy2MRPV1QjF7jDNQnsEtWY4K66+i1LBh87OPNpJhhhpkBOaxL/KbJ8JVrom7nmhxYKShC/Q5soxxruq7VfpNZc12bajr1sqqPCtuKfFdtmtOJPQt6sSbLPGTsEmo4/Qvq9XBRVxo51npuCNpjb31kauFsw2SHfDzRGUJ2E3diYKvCpYGTe3h9imzrWZRC7RNVbu7a+CzXHYlyv1e5MUJRjgvpYKZkTzONfzgufkZh45FfaUmLnbZrq+ce3G+EytK6Nysf02ODMbyI2x+7jHFPPUCZYYGrXqaLagNPL5eyjTYFx2kFONNp2NtVKwJG60r7ZHhXNipRwlgl9lCzk1NoOsFEyP5nZXCwW3RfX3CN5I6aVkBDkd9lh1timKytME06PSNQ4oc1r2kFNjdzZPMCkq3ymYE41tkZ02G5hN5NTYUwTPRqVi9ZZGbzpLhUpDsoucCvseQWm03Yyw33Inx0q9bFDV+tAtRW6M3ccvXR7VdfWwCdGGkudO97f2Vp4KOUcXX3K6Aic2Ezujaoxc6BbPed86G621wHQ3pFn7WcJORu7pp9bFNui9dtsnCOotN0m39oGdjHyFhYJgtd+Z6KuGGelWz/pYELzpwuxjJyOPs0Ww3r16JbUs9GObBWviFltWsJORr1YhmBu3ryXqUu8LPtQne9jJyIX+KZijd9Sip+GucamC6El/71hlQMr3ZQC7scV4QrDOebFSP1OttdsBu5R5NJouPZyZNvl5GPs/R4glWxF5oHKH3B0rjbBCUG+jFcoFwXtpJ00i9hzBX5qM3FsNmfsEy/SI/YBVgmUmOEM3fd3lI8F7jRZnKn3ZTpUGZQK5oz8LpoBc0wWLE2buUB8Jft6Mt59qtf1Gtj0yp1mjwXWgn032xf7+QncJymJfooNLoqgkWYNsU926rlE6t2ig/6qJ/avRDirTPalFX+V2uQScq9yClK5VV7MF7zqp7ZEpUuXTmOW4STBPp6QW3axwwNVguD3Wp5jhXZW0dsqxKefzHNtVGwzGaLCskZdRaKPdhoMr7LM6NlWSkavd3nrnQU37yz2tUx8boYEq7E5II8JN6q3VE9wsWJDksH6OfEdmRhmO94ZgMsgzSzDf6XH1Ay0TTI2VnhY8k21k+JFgkVPARTYI5hulm066G2uxYIV+oJc1DhmfWeQCo1xvUNIByCBbHXRLrFRsvWCP5eYps0+wyohY3X2C1XHLMAPIoy11QLDd1ISRz/W0oCzKdl7kBRXqBQdtMj3aaoqsFzyUSeQiGwXrLVEneDSh7QBrBa9EViHPAGNMMFq/KEDt7W3B3yO/LyNz+THBAv3le0C9f8W5oXC9nYJX0p6RnG+uYFPkxWUEOddL0acttFlt0nab405VglVujS3JL1Tgbh8LyqOtI2MW4ynBy/Ixzh6fJJxFfT7aawT1FplsjMHOM9RYT1jmkOAfUbCVQSM3UrV6c82yRTAz5a2R/p5SEYvAa1Sq1SAINpgc2YyM2uUOJtkeA3otbW4+1wUe9Jq1tqpUoczLfhD3VTK+leQY6kG/cEOUZ0un4xQY4Hxn657wRTKAnCu/kcf2/ygDyMOUWGiu+1Pmhtol8lWxoDQIZsk/FpDzzRe8bbxHVKr33SP0z3O2oXqn9YYzsvwORyOHc2/TBDOb7N9HiS1q/dujaQKpjFiMwWpsjTk6jwteaKL/yV4X7LFZvWBqoyswGTNyp1gkeNEIN9skRImYVLpBvS3GKfSAvbYn5S0yape/rVpQp0Hwt0YxXbwmC2aBfEsccn0C8sxMbiW5vulN65X5jTOafMuDgrny0d96++MixDZAvu2IgdQJeul+xPh4qO3qvewhCwRL4vzlVkceZUeLT6RSK8ck1TGLvtHX2g75RK8L/tgKyNDBSE95yWNRdrQNlh/n2qLWsKPun2rKfHGRpE2QuViVilhY31L18H2zlJiYZnNvg4lxWIXWOeDGo+h5hjdj87fBH1K4qG00ypDrScHqWCaz+crxW8Emj5umUnBvI+Q2GuXD6usDQZmLW9Sru1UaTASPCN5KuDzSxshwgUWCsoTRzjXeT5yats/pNqiLpQHGC97XJZPIqbHzfSAobZQE+FwneEvwogEu9LZgRmRHMoScGnuCHYLStKN9nWrBVp8KyiOjmUHk1NgT7RA8l+bSQ67vWKzGTvNjuf2MI6fDrrS2iUO0Uw1WFJ2NZAE5FXaOES5r5lXJLCGnwm6usoh8tNhZRj4a7HaA3FLsdoLcEux2hNxc7HaG3Bzsdoh8JOx2itwUdjtGTofdzpFTYR8DyIexFwtWu1E/w/zpWEA+jP2B4IAKtYIdbs82UPPU15PWqfKJ143KJkjLbq/k6q3AHuXqsgn9P9/x5WdYAUsnAAAAJXRFWHRkYXRlOmNyZWF0ZQAyMDIzLTA2LTA2VDE2OjM0OjE1KzAwOjAwyNh+rAAAACV0RVh0ZGF0ZTptb2RpZnkAMjAyMy0wNi0wNlQxNjozNDoxNSswMDowMLmFxhAAAAAodEVYdGRhdGU6dGltZXN0YW1wADIwMjMtMDYtMDZUMTY6MzQ6MTUrMDA6MDDukOfPAAAAGXRFWHRTb2Z0d2FyZQB3d3cuaW5rc2NhcGUub3Jnm+48GgAAAABJRU5ErkJggg==",
	MUTE: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADIAAAAyEAYAAABOr1TyAAAImklEQVR4Xu2ca0wVRxSAF0UbtUYbQTRiYvmh1agVQgIIxvpsaq34wr5itD+0prGlicYm1h9Wm8bG1MRXtcVUjP4xClYttvWB1HoREwRsFDWBSwGVyCWKqdegCKdzmHtYdnbnzu69XHnu92O9uzNnzmPm7O7MoKb1Hr0e6PVAN/YAtBxk4LBh9NvuubO5JqyjFTI6VNcmrOWIj+dXFi7k56Qkfh4+nJ8jI/k5Ksrajvv3+XWPh59ra/m5oICfT5zg5+Ji6/o99uqECdz0/fv5mfq8/XPCM8R+eet2MjL49bFju+oIY67jKcPpmRt+5IgsALPLZ7tnuwEuxiIA/6YiAJ7NCIB3JwLQfAzhrePRtJSRBvBkPAJQG44AuP90n3WfBbhwFwF4ewyiCmBmpsquTjeGVAobU1JsrCwABRoC8NCD6A4O9b/qb9Xfrr8NQO37H6FTpoj2drmAcIVPnRIN3fLjln1b9uk9OtSOtyu/sbHxReMLgO/OI7IRlJ0te/Z1eICse0xCgqynVRQgdt3T8eUqWw5VaktMtJspQj7CjD1l1SoxEDs/QVipaBjN6LqHT/8duxl7ZAFas8ZpYEI0oiZPFgNRfhTpuv5XaV4xA5EFxvyskQUqRAHRFSsfg6jM6T73y/Yh5sDYHSmmgNitaJ378vNpZOytQbqPo51aQqnZmCkKfE9L+WeBGJAwp28L/At6+nQuKC+PBDqVE6Kh2uFiuX9ENWbN4v7JzTUFQCgfYED02SNPH0TTIpqQDvdHhytQ1xdhkzrNiK4OD4g5VGIAmSvtHbxiZSWVzprFmG0OBBxH7MnsjqWoYx4bgOgWcv9VVKhsVo4QLmjePC4oJ0eWoloD8UJjNPfXwpE+z8OWIio1uu996xQ2fz4fMTk5AY6QlSvJZaV9S8NLw80ObL6MsOu9gTA4p3RX6e7SXaK/dH+Kd2ymrLQ0qhiTFrM0pk2Pb/oSYXcrkYZbrYGx2embqhFNq65DbFZqx2LULunRjqJbRMXkx7hifO+iuuyl8pzh/4OF1iEAtuUh5pfBxggE4EU6on5ZPOdBADavY6wHeP0Cor/HTy1GALafZvwG4PoeUctVlSA5JJfa4U7S9SC9SE+VXLv3yX/UHj+Tf9t0A/8BofUBgGufInrzFIjnFYj3D/otU/Dw4sNLDi+RzwlF5iLy+zQNb9cBVI7qGR2ht6Nql/R22q5YvqQGEe07dMg0Iv0H5MoVMuTeJkQ+QmQKP+iHmB3980wE4J9MRB9hVxMQAHHOKG0A4twtVI/sILnUDo1s0oP0EgNIdjjXgNe4u4HxlegHl8thQMrLSbH65YhzdQ4UIroiq8Ygajm0wCSmltPnEXV9Kkf6kxySq5JAelJ9skNVT3b/URUiBqSszGFAdAHPJyLO1cmCLMhusyRLjqEVP5nEO2l3lt1ZZh5ZxeMRtR5UTuzpJFcmgfQSOwLZoW7ZugT5z6hPk/lTWkxZvMKQIVSRcmygilC9j5IR3cFLEhhsFSHDi7AVuwOInqqmbUb08htrEOdaUD2yh+RS6qJ2SQ/Si8qT3s5btq5h/SwbNKh1pFgHZOhQ8e0jWIVytyMAr15CVAs++v3oZYz32Zp4rDvOHedcC6pHcmQPd/E66Ul6O2/ZSUAGD6aASL/U+RekPmf1PBPRtH4rEFPms33hUR2iaYXHEE1zXXEVuNimnKLhRZFFbHNPyrsMNi+QPBHRtPhqRNNeiUNsN2Mq+KwIYe2ORli7NxBNu5zDOKNpcbVxnji2SSg5KTkxOZG1m4Zo2msRSODtUs3GSYim9b+BiPLazHH5f8tyu1sf6r7NAO3VU3qaHLsPdcWXOm0s0zTvG95x3nHB95SeKsEb5R3hHSFar/uX7igCcvMmFXywF+mp7gze7ocRD4c9HCbKoc8K/boiIGdYduVHbhQSvGI9VcLZXxDRetrK2ua67BlC18W3j4ZrSE97AgRu77OZDLZeKPrR6F/bI4QKHm9dcnK73Plu8wd/u3f8J0kIewuqQ4IXX1iNaFrZt0jw8uxKcH/OWCuWzs6W1rc3QhYssI5w4D1HVXNtFaL3rBlfMNhs8l9jEFVtAJp72/IWossZOB8BUE2GqluwV0L0G/+dynYp42ERFlVAjBUfPKAGTi1msNnbUB0ZDQy2m73fe4h5yNNcU74rnx0AlBoOvoPIPzyXrEdCpbUu99d7jPuiHjW+uQZ9F4opJHYDInum1G1CQmfg48UIQGYtg62jWPc4tjHyLGK+/1keAnB94/Wvr28MnZ4kue4ZYn+fVjsFZM6cl53CyODT2xCAN7ci8gB9+DsCcPsqEvpAUAvWHWbuXFnHDzogxpFSUkIK0ORce5vO1/ABxElCajd6YfSi6EUAyzczvpEH6IdMBKBqNdLeWgL8tJrBFvCMASkpUWUguy8HDsvpilR+jARvMAVClqL29kXY35OkI3p7t1MQgE0DGAPlKSx4DbkEslf2WttBAYnzTfvpDqjyIIGbfQ8Q/S+dth5BAGiTs13JtHS6IYkxFcDuApdKvvUKINkfH68KhDHTOOz//oobBaeniz0lI5rRlf8MQYiMdWqiQKxbZzcQIQ+IsYFp02SppjodUfW/znOfvmdk9vDr06c7DcRLC4ioGFf44kXRIHrIwo4WOs3RnIQAWO9mp5Fw7lzIHBps9rLbM3g7iWzpBw/5WvnjQuTlxee/RASgaA+iWslMYPth8PDzYResQ4Otbzcg1oacPCkL0IrhCMDfRxEASnX0VtXwAWIRON+Ie+p9yg4A+lCj191LqxH1azLXKytLZV+w/uuk9enPpQ8e9J+r5T1Y3EQRmBzauDZpkioQoUpZnfy/1khJ4Y5NTTWmPPqvNUaO5Nf1TQLGHldfz3/X1PAz/Rcb4n+tQb87aX/temqF+/bjjxrFdQ9n3/bGXC/73fVs7dW41wM92QP/AwiYoBCInG1iAAAAAElFTkSuQmCC",
	NECK: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAMgAAADICAYAAACtWK6eAAAABHNCSVQICAgIfAhkiAAAAAlwSFlzAAALEwAACxMBAJqcGAAAE3BJREFUeJztnXnYHVV9xz/3fbOTPS9L0kAWlkJICYKCFFkaIRAoAURrQUQMoizGUtpqrdLHVqWC0Ie6oFgrWrqIgFBEhLJFgQASalirQJNIAoiYkH1P3v7xm3nm3Hln7r1z79yZuXO/n+c5z51775kzvznLzFl+5/cDIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCFKTm/eAqTECcDRwAvArpxl6XYGA+cDfcDSfEURAEcC/V74Ys6yTPFCXlSAQ4AxOcrwDwTl8Y4c5RAexxAUyDbgwJzkOBbY4YXPAUMyvv5Y4FYsH1YAIzO+PsAMYDtBeRyZgwwiRAW4m6BQHvR+y5pLHBn6geeA2Rld+1TgldD1p2V0bZ8KsNC5/h0ZX1/UYF9gM0HhfDgHGXYDbqO6kvYD92Jvl3Y02rcBPw5dbxfwN224Vj0ucGTYRL5dTRHBpwkKaDWwVw4yVIBzgDcY2FCWAAuAPVu8xlDgLOC+iGssB45vMf1mmAi85cjxqRxkEHUYAjxD9Ss+j64W2CD5Kqrfau4T/jHgC1jXaDK15RwOHA5cDNwCrItIcyvwJewtljUV4E6qHwSDc5BDNMApVFec8/IVh72AK4FVDKzUbtgEvAw8CTwMPAo8Dbxe57wtwDfJtzvzoZBMc3KURdShB5t79wtrLTA1T4E8hgHvB/6L6LdK0vAUcDm21pAn06h+o71Efm9t0SBXU12ZHgEG5SpRNSOwp+znsQH2cmAn8Y1hPdYgvo1NPuyducTRDMLy1pX1ylwlEg1xPAMr2RfyFKgBBgGTgIOBw4BDgf2BcRT3iXwlA/P5mFwlEg0xDBu0hgfGJ+UpVMmYS/Q4KuvFUdEkixhYgKsoxnik05mGTaOH8/dneQrVLnryFqBNLI74bTw29ZuHCkZZGInl4biI/57KWBbRAvMJnmzPYF0s//ttlPfB0E56gB9S3W11153Oz00ykZgjCAruHkx50O0OXJ2bZJ3Ll6nOw89SvZr/9vxEE0kZRbX6RQ/Vq739wMfzEq4D+TjVeXc7lqcrnd9G5SadaIrfEHQFhgGjMQ1bt4twdm7SdQ7nUN04nsHGIrs5v72am3SiadxFrBneb9OA3zq/bwdOz0W6zuBMbH+Ln1+/IVBrOcT5/ae5SCda4iaCAjzV+f1IbM7e/28bcFrm0hWfeVje+Pm0keodgmc4/303a+GyosyzOcud46nO8ROYXtRO7/tgbHbmrEyk6gzei832+Vq5O7zfnnTiTHWOf52NWCJNPkrwhLsq4v+wFupO4COZSVdcLqRaN2wX8IGIeNc6cS7ITDqRGq7q+3/ExAlvk+0H/o7i6j+1kwp27+H8+GhM/JudOFLj6UBmERTgwhrxFjCwUvw7tlGpWxiBPUTC+XBpjXMedeL9QbsFFOmzJ0EBvlgn7sUMrByL6Q7drWmYmkhYufPCOue5+27y3pcimqCXoC+9toH4H6R6SrMfU8qb1y4BC8AZVO8l96e+z6lzXoVgJnA75Z7sKTX+YmE/jXWZTgE2MPBt8k3KpeQ4EriBgfe5nsbGE66mwmttklFkwLMEBTmlTlyfw7CV4XDlWQac2AYZs+ZEbAo8fH8rMDNCjbCfc97T6YsosuJBgoJMYgZzEvA4AytRPzZ7U5Rtr0nYm+qZJzcswkz3NMpRzrn3pyumyJJbCApybsJzh2Jdq6gKtRmzAzw2NUnbx1hM1jhjEddj95qE05zzv5+apCJz3AoetdjVCGdjg/yoyrUGU6Uv4ixOHybbGuJl/9Mm03YXWb/eqqAiP1zDAp9oIZ0pwENEV7R+bEbnW5ixhbw5FJPF1TcLhweBfVq4xmVOWkU3iCFq8FcEBXlFi2n1ABcRbdnQDUuAvyRb49HTvGsuqSPbWmxlvNVp2b930ry8xbREjlxIUJDXppTmRKo1hWuF54B/xFTq90jp+nhpne6l7e5xqRW+R3r2ir/ipDs/pTQLSZEMqrWDNc5xWgPq17FFxa9g21CPqxH3YC/8ufd9JVahX8TcFbyOWVvZSGCqCGwhbii2KWkC1ij3AQ4AZmL2fBtlIfYmjTJk0Syug541sbFE4TmJ4En3gzakX8F8gNQan+QVHqB9lt5vd65zQpuuITLAna+/p83Xeju2cSgN27vNhk3Ad7DFznZyv3NNeZHqYA4mKMhFGV1zHDYQXkhtm7tphZ3YG+xCsluXecK5/ow6cUWBmUpQkM/kcP0+4FzszfIy6TWKl4AbsbWdPNZgXnBk6UStgoYp+8agPuBN73gZMD1HWcDkOQQ4CJuanYTNSI3ElCn7vXgVrKu2ATMy8Rom/wtYQ1+VqdQDeYWgYYzHNIJFBzKM4En3Rs6ylAnXIZC8SXUwFQKzoxtylqVM+BMR2/MWRLTOeqwwd6GNPWnQQ/D2aGQjWkfTDRVmq/dZQeYx08BdJNyYmxQZ0Q0NZLNzPCY2lmgUdyp5c2ysktANDWSLczwiNynKg5uHW2JjlYRuaCDuUy5uxqWC7WsoteJdg1wEXFfjf9fN2rY2yyIywHXyEme/aShW2Cso/9pQLSqYoYvNxD88DyXIz9LvR++GN4hrjSTufrdi6hOTMYME3coMzJ7YImzWrx67tVec/OmGBjLBOa61qLXQ+3x3+0QpPL5m7sIacdwu1vj2iVIMyt5ARmCOc3xqGSd42PvsZvVt/95r+ftw83Acpq0gOpQZVCv5HV8j7ijMsuJqzCpjtzEYW1TdRm0je7OpztPfb79o+VH2N8gBoe+1dlCux/Z0j6P9+ymKyJHYeG0xtdc3hoS+h/O4VJS9gcwKfa+nWOfvGSmDBcWk+Pf8SJ144YfMIW2QpTCUvYEcHvper+vkN5A5bZCl6Pg2eR+rEy/cQOT+uUPpwcYTbn/5jDrnTCHQUu0mva0JBLsf61k+eS/VefomJX7QlvbGsAWtcaHf6r1BXsE2Jw3CBqPdwglYXViOLRTWIpyHfZTYgU6ZG0iU59p6DaSfoItxcrriFBr/Xh9vIG5UnfnjFGUpFGVuIGdG/NbI/fqVZC7doXbSQ9BAGjFsEZWH70lPnGJR1gZyMANnsKCxCu83kCl0h8WOWQTjjnoDdIiuM4cBB6YmUYEoawOJ08ptpIEsJthKemo64hQa/x4305jyYVydKaUmdBkbyHDg/Jj/GmkgWzCnltAdDcQfqz1Ja3vM51NCtZMyNpAPEa9E1+iY4lHv8+gaaZWBvYAjvON6C4T1mACc12IahaNsDWQwZqi5VXzFxV7MsWdZcWf6Wm0gYHlfKoPoZWsg5zPQONyjEfHq4VaW05uWpvj497aL5kyzhvN2P8zyvSgguzHQO+0SzAef//3cBOk97Z2znhL2rbH82oLdYxLXCOcR5Oc/Ac9TnecrKNHe/zK9QT6FmfJ0+Weq77GRXXI+D3mfIynnJqqTCfZ2PJDgvH7nuILlsctkzNtVKShLAzkAayAu6zFPUO7AvJ/Gcd0bl3Eh7CznOEkDcR8yvZhh7rB9rE8D+zYnVrEoQwPpwZxWhvcp3ID5E2z2DbKQYNrzdMo1+BxKoB6yhWBSohHcPKxgHqbCb5FhWJl0fP3q+BsAFjDQDdoWzH8fVN/jzgTpbgB+5h1PiLhGJzOHQFv5IZIZgAu/QQCuIbBg6TMbuLgp6QpEpzeQWcBVEb9fj/n/g2oFxR0J07/LOf6ThOcWmfc5xz9KeK77kPHrz6vANyLiXoOp/YgcGA38koHOZVZTvbj3b85/SbVOp1K976EMpv6HYUan/fv6vYTnn+mce6Pzex/mJyRcHs9TbXqpo+jUN0gPNjiMMhjwGayR+LhjhyRdLLD9Ef4UaB/wRwnPLyInE1h6eQx7+ifBfQu7efs74LMR8WcA/0J3aEYXBteRvRsWMXDPx63O/82Y9PkL5/zvNiduobiZ4H4WNHH+XOf874f+68UaXVTZXNGkvCIh84kugI1EW9i4w4lzfBPXm0SwHXUdtU3iFJ3RVDu/2b2JNE4gyM8fRvx/IOZtN6qMSqerVTTmEe859oKYc+524vxhk9d103hfnbhF5nxqV+5GONZJI26A/xGiy2gH5dZty5V3E++D/Poa57k+vd/R5LXdgWnSWZ8i8QDBfTRbUd/ppHFvTJwKNqsVVVabKNeUeSGYTfxr+35qzy497MRt1obTIAI9rx2YZ9pOY28Cf43LaN565GEE+flgjXiDqW6Q4e7wsU1eX4Q4ifjG8Rz192v83InfipnMK5x0Lmshnbz4DIH8n2whnZlOOvU0gMczUJnRDxsop45bprwfsxUblcEvUd+GEwRauf3APi3IsgeB9uszdNa0ZQXLL//p3comsP0I8vN/Gog/CXiZ6DLcSjn13DLhEwRdgnBYjhlVaIQXnfP2bFGmbztpNTueyYPjCOT+WotpTXbSeqHBc6YAvya6LHcCl7QoU1cxCPgq0ZnpF8rkBOmtcM4dXSduPQ5y0vpWi2llyU0ElbFVB0F9BHmwNMF5ewP/S3y5Xkd3WtVPxHjgHuIz8UmsgJKwyjk/DVURf11lA603uCwYTzD7F17Ya4YRBPlZzwpjmD6sDOPK924GWsMUHm/DZlfiMu9WmnP55VeOtBxOHunI1AnaqpcRyBtlKywpFYKu79omzt8NuI34cv4/Sm4xPikV4GPEr3H0A5+neb2xHV4aq1qWNOA+OmOw3kMwBrszxXTv8tK8pcnze7AyjSvvTdhiY5HzNhPGYZkcl1Gribaxm4QvYop0rUxthjmGQMZ3pZhu2swhkPOIOnGT0IuNZVpVdj2N6i5wONwMjG3xGh3LHGAl8ZnzKK1Ny7abhwgKsaj8CJPxJ3kLUoN9MCsycfVgBV3mN3IU1ZZGwmErtr+86DMa/tTpDpLNqmXFvgRjhXfmLEs9erEy30p8vfgaXeCz5VSqp12jZqlm5iZdcvy3yJfyFiSC6zDZ7slbkATMpPYs1yuUVNlxb2qPNdZii0VFf2uE8ccib1GsXXNjMasu/cBROcuSlF7gUqp3PYbDDyjmWzsxwzATMBuJv9kbgYl5CZgCvrZwM5uP2sUnCdYVOpWJWN2IqzcbgL+mQ436VTA9quXE3+DDlMMB5Luw+1lGMUwDDcXcyPXTWeowcRyOWZeJq0dLsT06HTMlPBt4gvgbWoKNRTrmhhrAf4ucnbcg2MaxfuDHeQuSIhVs7LGE+Hr1OM3tGM2MowgW0KLCs9hbpVMNRdTCf4vkvXDYC/yK9Nc9ikIPZn7pWeLr2b2YtkNhOJra+lNPYSrNZWwYLv6MVqsLm63gu2jupJmrZujBdnkuJr7e3U3zW6xTEfAUavcN78W6W2XqStXiOExb9mM5yrAAW5fJrWJkTAWrY7Ue0D/FTB1lUg+HYzoyL8QIsxlTA++ktYw0GUm+D4QKxZpuzpKZWN2L0+l7HhuftcUqzb7Al4nXm1mKeRdKqoouRNr0YXVxKdF1dRVwNQMdLTXFGcQPvHdgeyPmUv7xheg8erC6eQfxpqLuowUPYq4FPTcswwwYJLXpKkReTMbq7DKi63RTypDznAS2Av/pJaS3hehUeoATsZ2VrmJkrLvvWgPKCrbwNRrTfVldI64QncYEbAV+DYG9YiGEEEIIIYQQQgghhBBCCCGEEEIIIfJiOPA9bPfg2cCQfMURgqHAB4D/xswG5WoWyN8D7Yc3gCtpzRegEM1wEHAV8CbVdXJenkJNx6wKRunYPwn8GSWxgCcKyT7A5ZhhkKg6+DvMqmeu7I65TNtO/Mb5xcDfYkbAOs28qCgOvZgxvM8BvyC+vu0EbsDqZmGYjvX5fIc1cWEVZqf3EuBQimGNUBSTQZhf9ksxr1RxvRU33EnBjYZMw9wbxPk2D4cNmEP6a7DB1QzUaLqRwVjFPhe4FrMzVsumczjcThtM2bbTRE0fcCFwEckd4WzH/Hr/ErMUuNQLy4BXSc/foMiWIZgtg+nYg3Q6cKAX9if5g3EjNov6VayupE4WNpx6sb3s87EZhTSm3X6LNZTXveM3vfCWE9YC67ywAbOXtCuFawvb2z0cs8E12gtjMJd6ftgd2MMLE7GGkdaY4BHgX7G95etTSjOSrI2cjcYayXswa3dtMeJVg01e2Axs8T63hsI253Nb6L91wHew6exOZCLwYawchmBrBkO94yHO8dBQGI492IZjXmqzLjeAn2PjkFuwnkTpGY41kmuBpwnchRU93NWOzMiIn5B//jUaVgI3AR8E9mxHZjRCnoPhzZhNVd/Q8ljMQvwR2GBrFgWYw45gS94CtEBRZV+HPSR/gbnOeIzAt0yuFN2w9BhshXR/zO3wVGzAPwnYC+sqpEk/NnZZg5k5Wo1NS6/CxjivYf3edSlfNyvGYCpBk7Hu1u7Y07nPC2nnp89OgvxbSTDp8itscO37rSwcRW8g9RgCjMfePqOwQeMwLwyi+g250wv+uGKzF9ZjsyH+YL6bB/KDsLwc44WRXhjuBX980ovVHb87tN0L/rhuPZaf/oPmLbo7X4UQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEKC7/D5jjP63oRxJoAAAAAElFTkSuQmCC",
	SHRINK: "data:image/png;base64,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",
	EXPAND: "data:image/png;base64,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",
	UP: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAMAAAD04JH5AAAA21BMVEUAAAASVyEPVyERVCMSVSMAahUTViIPWCINXB0MWh0HYxoBaRUBaRYHYhoJYRv/AKoAaxW/AIAJXxsIYRoAahUIYBsAZhoAahUIYBkIYRsAcRwIYRoJYhwJXhwGYxkGZBoHYhsHYxkHYhkAahUHYhsHYRoIYRoMXB5AIEAAahUAgAAAbBYAbBQAaxUCchgDbhgAcRUCbhgAcRYAahUCbRcAchYBbBcCbBcAaxUAcxcAbBUAeBcAbxYAbhYBbhcAehgAbRUBdhgAbhUAbxUAdxcBfRkAcBYAbRYAdheYyujfAAAALnRSTlMAVVVJSP5EQz0+wuzsw7ID7ASzvve/Cva/vgm9UVF5eHJxcv1zw8NWCPoCO0A+dAZEsQAAAiBJREFUeJzt2tduwjAYhmF3pHsPuvdkFGgoLXuv+7+iEiBNArZ/GzxU6f/ODETvc4YSheBwONx/39Ky3f5KOr1qtZ/JZj8tClYyruO49gReP5ezJxj37Qn8vi1B0LcjWAv1R4J1s/2Nr3B/KMh/b5jt5yN904LZvlkBrW9SQO+bE7D6pgTsvhkBr29CsMnt6xdAfd0CuK9XINL3BD+aBGJ9fYJo3ym4heDvOHzQJZjuF7e2S/6ptLNb1C2Y7pf39g8q/rFycHhU1iuY6R8TclL1z9UTQk61Cmj92FkAOIsRcq5RQOvPAMiFNgG1Ty7DgEvvE10Cep8C0CRg9GkALQJWnwrQIJjpX/nfUAHKBew+A6BYwOmzAEoFvD4ToFDA7bMBygT8PgegSAD0eQAlAqjPBSgQgH0+YGEB3AcACwoE+hBgIYFIHwQsIBDqw4C5BWJ9AcCcguj9L7MvAphLcF2LPH9j9oUA0wK3dgMCbuuN4BJOXwwQFTiN+h0IIPfNln8Jry8ICAucVvMB7ocE3L4oIBAM+48i/T8Bvy8M8AXi/YkA6IsDxgKZ/kjwBPQlAJ7gSarvCdodfl8GQC46bbk+Ic/dF+AXMgDy2pXsE/L2rhLw/ibbhycF0DEEIAABCEAAAhCAAAQgAAEIQAACEIAABCAAAQhAAAIQgADrgFi8V5qsF/feJzQO6A/cyQZ9G4BEMvUxWSqZsADA4XA4RfsFaGPntagliToAAAAASUVORK5CYII=",
	DOWN: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAMAAAD04JH5AAAAz1BMVEUAAACAAACkAACjAACgAACZAACjAACqAACjAACEDw8AYGAAVVWRCQmQCAiQCQmSBwmSCQmQCQmPCQmUBwmjAACjAACRCQmRBwmSBgaUBgaOCQmPCgqGERGIERGIDRGzAACjAACOCQoAv7+kAACOCgqSCAihAQGQCAh+ExN4FRV6FhZ4EhJ5EhKoAAC1AACuAACtAACmAACqAACjAAC/AQG1AQGrAAC4AACpAAClAAC5AAC7AACpAQKvAACoAQGmAgKyAACnAACkAACnAwOtAgJaQUIhAAAALXRSTlMAAjtAPgr6CfZXCAl0w8Rzc76/cv3+cnJ6eVFQPTw8CvezBOy0w+zEQ0hHVVSbwhuhAAACIElEQVR4nO3aR1fCQBSG4ViwVwQrCoIiFggSOiL1//8mAwYIZGbuDZly9NxvxSwy73OygQUWjUaj/d1tbG5te9va3DAAiBVLtrdSMWYCsFP+9FbeMQHY3as43ip7uwQgAAEIQAACEIAABCAAAQhAAAIQgAAEIAABCEAAAhCAAP8QsH8gE3C4H7Z/VD2WCTipnobrn9XqjXN5gHijXrsI128mWm2xIAQg3mglmmEEbj/pJAEBHuD23etCCKZ9BxKgAdO+ex1a4PUhARbg9fGCy1kfECAB8/5UcAX3rzvF2QNiAQ7g67vXFTs3IOD2y148IRKgAEt9J9n9vgMBVqrXRQkwgNV+7x7uowUIQKCfwvSxAhiwbh8pAAHr93ECCBCljxIAgGh9jEAMiNpHCISA6H1YIALI6AcFK79QBAA5fegd8AGy+sA74ALk9cUCHiDQf1i/LxRwAHL7IgEbILsvEDAB8vt8AQsQb8vvcwUMgJo+TxAEqOpzBDE/YPJ/QnV9tiDtB6TV9tmCzAKQUd1nCB6zuQUgl31S3A8K+s/5wew0yL/0VfcDgqE9nB+XDqr6qwJn6Pu8dFDVDwg4U9fHCVT2MQK1fVigug8J1PfFAh19kUBPny/Q1ecJ9PXZAp19lkBvPyjQ3beswmjpu7E7KujtW9arT+D233T3/QIz/YXAVH8mMNf/FZjsTwS2bbLvCsZjo33Lev8w26fRaLTo+wHnf919nhQQQQAAAABJRU5ErkJggg==",
	LEASH_HANDLE: "data:image/png;base64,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",
	LEASH: "data:image/png;base64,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",
	PENDANT: "data:image/png;base64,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",
	SPLAT: "data:image/svg+xml;base64,PD94bWwgdmVyc2lvbj0iMS4wIiBlbmNvZGluZz0idXRmLTgiPz48IS0tIFVwbG9hZGVkIHRvOiBTVkcgUmVwbywgd3d3LnN2Z3JlcG8uY29tLCBHZW5lcmF0b3I6IFNWRyBSZXBvIE1peGVyIFRvb2xzIC0tPgo8c3ZnIHdpZHRoPSI4MDBweCIgaGVpZ2h0PSI4MDBweCIgdmlld0JveD0iMCAwIDY0IDY0IiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHhtbG5zOnhsaW5rPSJodHRwOi8vd3d3LnczLm9yZy8xOTk5L3hsaW5rIiBhcmlhLWhpZGRlbj0idHJ1ZSIgcm9sZT0iaW1nIiBjbGFzcz0iaWNvbmlmeSBpY29uaWZ5LS1lbW9qaW9uZS1tb25vdG9uZSIgcHJlc2VydmVBc3BlY3RSYXRpbz0ieE1pZFlNaWQgbWVldCI+PHBhdGggZD0iTTIyLjQ5MSAyLjYzN2M1LjY3OSAxMi44ODMgMTIuMzUxIDIyLjI0OSAxOS43OSAyNi41NWM2LjMxNCAzLjY0NiAxNC4zNjkgMS41MzEgMTcuOTc4LTQuNzNjMy42MTYtNi4yNjYgMS40MTctMTQuMjk5LTQuODk3LTE3Ljk0NmMtNy40NC00LjMwMi0xOS4wOTgtNS4zNjUtMzIuODcxLTMuODc0IiBmaWxsPSIjMDAwMDAwIj48L3BhdGg+PHBhdGggZD0iTTEyLjE4MSAxMC45NTNDNS43MTMgMTkuOCAyIDI3Ljk0NSAyIDM0LjY0MWMuMDAyIDUuNjggNC41NjMgMTAuMjkxIDEwLjE4NCAxMC4yOTFjNS42MjcgMCAxMC4xODItNC42MTEgMTAuMTgyLTEwLjI5MWMtLjAwMS02LjY5Ni0zLjgyMS0xNC45NzUtMTAuMTg1LTIzLjY4OCIgZmlsbD0iIzAwMDAwMCI+PC9wYXRoPjxwYXRoIGQ9Ik0yOC45NTUgMzEuMjIyYy0xLjE4MiAxMC44OTktLjMyNiAxOS44MTIgMy4wMTggMjUuNjA3YzIuODQgNC45MTkgOS4wOTIgNi42MyAxMy45NiAzLjgxNmM0Ljg3Mi0yLjgxNSA2LjUxNS05LjA4OSAzLjY3Ny0xNC4wMDdjLTMuMzQ0LTUuNzk4LTEwLjc5LTExLjA1Ny0yMC42NTUtMTUuNDE2IiBmaWxsPSIjMDAwMDAwIj48L3BhdGg+PC9zdmc+",
	LIGHTBULB: "data:image/svg+xml;base64,PD94bWwgdmVyc2lvbj0iMS4wIiBlbmNvZGluZz0iaXNvLTg4NTktMSI/Pg0KPCEtLSBVcGxvYWRlZCB0bzogU1ZHIFJlcG8sIHd3dy5zdmdyZXBvLmNvbSwgR2VuZXJhdG9yOiBTVkcgUmVwbyBNaXhlciBUb29scyAtLT4NCjwhRE9DVFlQRSBzdmcgUFVCTElDICItLy9XM0MvL0RURCBTVkcgMS4xLy9FTiIgImh0dHA6Ly93d3cudzMub3JnL0dyYXBoaWNzL1NWRy8xLjEvRFREL3N2ZzExLmR0ZCI+DQo8c3ZnIGhlaWdodD0iODAwcHgiIHdpZHRoPSI4MDBweCIgdmVyc2lvbj0iMS4xIiBpZD0iQ2FwYV8xIiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHhtbG5zOnhsaW5rPSJodHRwOi8vd3d3LnczLm9yZy8xOTk5L3hsaW5rIiANCgkgdmlld0JveD0iMCAwIDI3OS42ODIgMjc5LjY4MiIgeG1sOnNwYWNlPSJwcmVzZXJ2ZSI+DQo8Zz4NCgk8cGF0aCBzdHlsZT0iZmlsbDojMDAwMDAyOyIgZD0iTTE0My4yNSw1NS40ODZjLTQxLjA2LDAtNzQuNDY1LDMzLjQwNS03NC40NjUsNzQuNDY1YzAsMTYuODI0LDUuNTExLDMyLjcxMSwxNS45MzgsNDUuOTM5DQoJCWMxLjk5OCwyLjUzNiw0LjE1LDUuMDMzLDYuMjMsNy40NDhjNi4yMTIsNy4yMDgsMTIuMDc4LDE0LjAxNywxNC4xNjYsMjEuNjc1YzAuMDQ1LDAuMTY1LDAuNDM4LDEuNzczLDAuMzgsNy4yNDdsLTAuMDEsMC43OTENCgkJYy0wLjA2Myw0LjQ0NC0wLjE0NywxMC41MjgsNC4zNTIsMTUuMDkxYzMuMDgxLDMuMTI1LDcuMzk5LDQuNjQ1LDEzLjIwNCw0LjY0NWg0MC4yNzJjNi4yNjgsMCwxMC43NzQtMS41MzQsMTMuNzc2LTQuNjg5DQoJCWM0LjA2MS00LjI2NywzLjc4OS05Ljc3OSwzLjYwOC0xMy40MjdjLTAuMDMyLTAuNjQ1LTAuMDY2LTEuMjk2LTAuMDc0LTEuOTQ0Yy0wLjA2NS01LjQ4LDAuMzQ1LTcuMDI1LDAuMzYyLTcuMDkNCgkJYzIuMTIxLTcuNjU3LDguOTkzLTE1LjczMiwxNS4wNTctMjIuODU1YzIuMDIzLTIuMzc3LDMuOTM0LTQuNjIyLDUuNzE0LTYuODc5YzEwLjQzMS0xMy4yMywxNS45NDQtMjkuMTIsMTUuOTQ0LTQ1Ljk1MQ0KCQlDMjE3LjcwNSw4OC44OTIsMTg0LjMwNSw1NS40ODYsMTQzLjI1LDU1LjQ4NnogTTE4OS45ODIsMTY2LjYxNGMtMS42MDcsMi4wMzYtMy40MjksNC4xNzgtNS4zNTgsNi40NDUNCgkJYy03LjA3LDguMzA3LTE1LjA4NCwxNy43MjItMTguMDg5LDI4LjU3MmMtMC40MjksMS41NDYtMC45ODgsNC4zOTUtMC45MDUsMTEuMjczYzAuMDEsMC44MzUsMC4wNDksMS42NzUsMC4wOTEsMi41MDcNCgkJYzAuMDMyLDAuNjU3LDAuMDc1LDEuNTIzLDAuMDcxLDIuMjA5Yy0wLjUyOCwwLjA4Ni0xLjMyNSwwLjE2Ni0yLjQ3NSwwLjE2NmgtNDAuMjcyYy0xLjI3NiwwLTIuMDIyLTAuMTM1LTIuNDA1LTAuMjM3DQoJCWMtMC4xOTgtMC45NzctMC4xNy0zLjAwNy0wLjE1Mi00LjI4N2wwLjAxMi0wLjg0NGMwLjA3Mi02LjkxOS0wLjQ4My05Ljc4OS0wLjkwNy0xMS4zNDhjLTIuOTgtMTAuOTM2LTEwLjU3NS0xOS43NDktMTcuMjc1LTI3LjUyNA0KCQljLTIuMDY2LTIuMzk4LTQuMDE5LTQuNjY0LTUuODEzLTYuOTQyYy04LjMyLTEwLjU1Ny0xMi43MTgtMjMuMjMyLTEyLjcxOC0zNi42NTRjMC0zMi43ODksMjYuNjc2LTU5LjQ2NSw1OS40NjUtNTkuNDY1DQoJCWMzMi43ODMsMCw1OS40NTUsMjYuNjc2LDU5LjQ1NSw1OS40NjVDMjAyLjcwNSwxNDMuMzc5LDE5OC4zMDYsMTU2LjA1OCwxODkuOTgyLDE2Ni42MTR6Ii8+DQoJPHBhdGggc3R5bGU9ImZpbGw6IzAwMDAwMjsiIGQ9Ik0xNjEuNzY2LDIzOS41NjRoLTM3LjA0MWMtNy45OTUsMC0xNC41LDYuNTA1LTE0LjUsMTQuNXYxMS4xMTdjMCw3Ljk5NSw2LjUwNSwxNC41LDE0LjUsMTQuNQ0KCQloMzcuMDQxYzcuOTk1LDAsMTQuNS02LjUwNSwxNC41LTE0LjV2LTExLjExN0MxNzYuMjY2LDI0Ni4wNjksMTY5Ljc2MSwyMzkuNTY0LDE2MS43NjYsMjM5LjU2NHogTTE2MS4yNjYsMjY0LjY4MmgtMzYuMDQxdi0xMC4xMTcNCgkJaDM2LjA0MVYyNjQuNjgyeiIvPg0KCTxwYXRoIHN0eWxlPSJmaWxsOiMwMDAwMDI7IiBkPSJNMTQzLjI0NSw0NS43NzljNC4xNDMsMCw3LjUtMy4zNTcsNy41LTcuNVY3LjVjMC00LjE0My0zLjM1Ny03LjUtNy41LTcuNQ0KCQljLTQuMTQzLDAtNy41LDMuMzU3LTcuNSw3LjV2MzAuNzc5QzEzNS43NDUsNDIuNDIyLDEzOS4xMDMsNDUuNzc5LDE0My4yNDUsNDUuNzc5eiIvPg0KCTxwYXRoIHN0eWxlPSJmaWxsOiMwMDAwMDI7IiBkPSJNMjQxLjkxNywzNC41OThjLTIuODU4LTIuOTk1LTcuNjA2LTMuMTA2LTEwLjYwNC0wLjI0OGwtMjIuNzcsMjEuNzMNCgkJYy0yLjk5NywyLjg1OS0zLjEwNyw3LjYwNy0wLjI0OCwxMC42MDRjMS40NzQsMS41NDQsMy40NDgsMi4zMjIsNS40MjcsMi4zMjJjMS44NiwwLDMuNzI1LTAuNjg4LDUuMTc3LTIuMDc0bDIyLjc3LTIxLjczMQ0KCQlDMjQ0LjY2Niw0Mi4zNDIsMjQ0Ljc3NiwzNy41OTQsMjQxLjkxNywzNC41OTh6Ii8+DQoJPHBhdGggc3R5bGU9ImZpbGw6IzAwMDAwMjsiIGQ9Ik0yNjQuMjczLDEwOS41OTljLTAuMDA0LDAtMC4wMDgsMC0wLjAxMiwwbC0yOS4zMTEsMC4wNDdjLTQuMTQzLDAuMDA3LTcuNDk1LDMuMzctNy40ODgsNy41MTINCgkJYzAuMDA3LDQuMTM5LDMuMzYzLDcuNDg4LDcuNSw3LjQ4OGMwLjAwNCwwLDAuMDA4LDAsMC4wMTIsMGwyOS4zMTEtMC4wNDdjNC4xNDMtMC4wMDcsNy40OTUtMy4zNyw3LjQ4OC03LjUxMg0KCQlDMjcxLjc2NywxMTIuOTQ4LDI2OC40MSwxMDkuNTk5LDI2NC4yNzMsMTA5LjU5OXoiLz4NCgk8cGF0aCBzdHlsZT0iZmlsbDojMDAwMDAyOyIgZD0iTTc0LjM4Niw2NC42ODRjMi44NTktMi45OTYsMi43NDktNy43NDMtMC4yNDgtMTAuNjA0bC0yMi43Ny0yMS43Mw0KCQljLTIuOTk0LTIuODU4LTcuNzQyLTIuNzQ5LTEwLjYwNCwwLjI0OGMtMi44NTksMi45OTYtMi43NDksNy43NDMsMC4yNDgsMTAuNjA0bDIyLjc3LDIxLjczMWMxLjQ1MiwxLjM4NiwzLjMxNSwyLjA3NCw1LjE3NywyLjA3NA0KCQlDNzAuOTM3LDY3LjAwNiw3Mi45MTIsNjYuMjI4LDc0LjM4Niw2NC42ODR6Ii8+DQoJPHBhdGggc3R5bGU9ImZpbGw6IzAwMDAwMjsiIGQ9Ik00NC43MjksMTA5LjY0NmwtMjkuMzEtMC4wNDdjLTAuMDA0LDAtMC4wMDgsMC0wLjAxMiwwYy00LjEzNywwLTcuNDkzLDMuMzUxLTcuNSw3LjQ4OA0KCQljLTAuMDA3LDQuMTQyLDMuMzQ2LDcuNTA1LDcuNDg4LDcuNTEybDI5LjMxLDAuMDQ3YzAuMDA0LDAsMC4wMDgsMCwwLjAxMiwwYzQuMTM3LDAsNy40OTMtMy4zNTEsNy41LTcuNDg4DQoJCUM1Mi4yMjUsMTEzLjAxNiw0OC44NzIsMTA5LjY1Miw0NC43MjksMTA5LjY0NnoiLz4NCjwvZz4NCjwvc3ZnPg==",
});

export const SVG_ICONS = Object.freeze({
	STAR: "m12 .288l2.833 8.718h9.167l-7.417 5.389 2.833 8.718-7.416-5.388-7.417 5.388 2.833-8.718-7.416-5.389h9.167z",
});

export const AUDIO = Object.freeze({
	INJECTION: "data:audio/mpeg;base64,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",
	HEARTBEAT: "data:audio/mpeg;base64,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DwJGf/RGAR/9iHe3y8rueM3uHdcZVVAQuS87AotBTEFNRTMuOTkuNaqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqgH227bbbbIZAJh/tvmgwGc/2hq0zmVFuAw5F0CosVHAY2QqTaODSlDXMzQmwDBWqOiwqJLeITxQemsBAYFFGUEOqCjjT0bYFhlzMJrJ0f0Y6jTMR4YriOglZaHcWEUJcDcHrVp+nOqkOJqjWd81PSToamjbcJ02wOoqXHycJdlyQp4NhOE5O58sPCcmIrmEdBWK//PiZJIpygr833NPHQ54BlJeEEQCI21QxoxTHQpni6PZlajShK4qGt03Iag0o2mmnnR2Kh8SMn5vLh4u2BKiyLY/C2RD2c3ZeCUNzYgy5xB4IS2l4NdxQRYMGkSxFoEtxCXriXAWYzy6K1XrgtyWVZK1ccLmOo9y0QomAvzTYxSmU4zFO8n56laJsEpLplDWY3WZlWVCkS/N6QN5OxUizKxR4TCsURvNyGnAh6TMYlRl67ioWk0FeqsMb9Rkueog0jWVSNiOtmQOZ26Tx1qg8T5Dbltm32322wtz72KEgOphAcJ06LvConeCZt9NNcXT6fbmtulift/9n+N9236lfo3sbScUMeme0s8PVUuSWRtGm14EdVouZyutImoLB+aHxjpgNitGl+I0ZF4QRitBSGSxx0bKSNp1Y2b+MGMKgOLjgi0adgvZDAZvVBsXARtO4aHEiNxqDaXaGxYFrsLAQKjy4aHZ6nSZc+1VbDK2JR1ubT4fgZPdvmbwGx1YBak+xdR9RUcAzbrslXEvtd6xmVoxO+9CwDSWZvxxMtG5dSvo0sdLJlSIcNpxMBmo5KKNv2FMCUrj6p2OWU9XZWUqxWGKOguthjDl5NYbE2V/4KQUZ8oZAcZWs60DMnStYypQxJ8E3mY3VjOkwt/21XayKWM5hT+xB3ZDAcXUGctukYUWRsTmf+ytVmBalf/z4GT/MFIK3h97eiQi08YAfsGGOVVrSwrOl6LKep/W+YQ4DY1ewwpszhajDpDN2W1nFN0OkcXpPsswW+zViTBGGoprpbgrpTuAWITCMsOV2pK1onqjUYZsxBlKWjxtZX+yxTOH4k1eXP+5kFlABBNCX/fxzWstuzqMs3UNcFjjXmcP+tRB52mIOC7cP1GOrTbde79JoswdkFa62221gGJgeySUfFIcG1jowzCtK3JzT594Yk8MM9dXB1WnVPcdFLUpaiK1OjveR6M7OCnDGCLrIjH6UhbDWERV13hZNm5PSqRRSHTUK0EUoeJ+ZyAnAo7wHEOMfuDIEksNnlabCvlAEDiegOFVnssNjCasQyMg0ciEAlQJVfPmTGEI9cUkC7vLVDlMQU1FMy45OS41VVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVQ==",
});
