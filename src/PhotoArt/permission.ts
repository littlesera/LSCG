import { PhotoAllowance } from "Settings/Models/photoArt";
import { askPhotoAccess, knownPhotoAccess } from "PhotoArt/access";
import { getCharacter, GetDelimitedList, hasRemotePermission, REMOTE_LEVEL_LABELS, type RemoteAccessLevel } from "../utils";

/** A choice of who may send photos of you. "Friends" is stored as "Whitelist" with `friends` set (see PhotoArtPublicSettingsModel). */
export type PhotoLevel = PhotoAllowance | "Friends";

/** Who may send photos of you, from the most open to the most closed, as the settings list them: the remote access levels. */
export const PHOTO_LEVELS: readonly PhotoLevel[] = ["Public", "PublicExceptBlacklist", "Friends", "Dominants", "Whitelist", "Lovers", "Owner", "Nobody"];
export const PHOTO_LEVEL_LABELS: Record<PhotoLevel, string> = {
    ...(Object.fromEntries(PHOTO_LEVELS.filter(level => level !== "Nobody").map(level => [level, REMOTE_LEVEL_LABELS[level as RemoteAccessLevel]])) as Record<Exclude<PhotoLevel, "Nobody">, string>),
    Nobody: "Nobody but allowed members",
};

/** The choice as the settings show it. */
export const photoLevelChosen = (s: { allowance?: unknown; friends?: unknown }): PhotoLevel =>
    s.friends === true && photoLevelOf(s.allowance) === "Whitelist" ? "Friends" : photoLevelOf(s.allowance);

/** Stores a choice so that older versions, which read only `allowance`, never let in more than it says. */
export function choosePhotoLevel(s: { allowance?: PhotoAllowance; friends?: boolean }, level: PhotoLevel): void {
    s.allowance = level === "Friends" ? "Whitelist" : level;
    s.friends = level === "Friends" ? true : undefined;
}

/** The level someone picked, or "Nobody" for one that's missing or that this version doesn't know. "Friends" isn't one stored:
 *  sent that way by some other client, it's unknown, and nobody. */
export const photoLevelOf = (level: unknown): PhotoAllowance =>
    level !== "Friends" && PHOTO_LEVELS.includes(level as PhotoLevel) ? level as PhotoAllowance : "Nobody";

/** Member numbers from a list someone typed, or that came from their client: numbers only, whatever else is in it. */
export const memberIdsOf = (list: unknown): number[] =>
    typeof list === "string" ? GetDelimitedList(list).map(id => Math.trunc(+id)).filter(id => Number.isFinite(id) && id > 0) : [];

interface PhotoRules { allowance?: unknown; friends?: unknown; allowMembers?: unknown; blockMembers?: unknown }

/** Whether `member` may send photos of `wearer`, by `rules`, theirs: their blocked list keeps them out, the wearer's owner
 *  included; their allowed list lets them in; and otherwise they need BC's item permission and to be within the level picked.
 *  "ask" where only a friend list could say, which only the wearer's own game has. */
function photoDecision(wearer: Character, rules: PhotoRules | undefined, member: number, itemPermission: boolean): boolean | "ask" {
    if (memberIdsOf(rules?.blockMembers).includes(member)) return false;
    if (memberIdsOf(rules?.allowMembers).includes(member)) return true;
    if (!itemPermission) return false;
    const level = photoLevelOf(rules?.allowance);
    if (level !== "Nobody" && hasRemotePermission(wearer, level, member)) return true;
    return rules?.friends === true && level === "Whitelist" ? "ask" : false;
}

/** What of theirs an answer about photos of them holds for: when any of it changes, it's asked again. */
const rulesKey = (rules: PhotoRules | undefined) => JSON.stringify([rules?.allowance, rules?.friends, rules?.allowMembers, rules?.blockMembers]);

/** A local development build (`npm run watch` / `npm run dev`, served from localhost) may photograph and render anyone, to test
 *  with test characters: no one's photo permission is checked, and no one's game is asked. The define is false in every build
 *  CI makes, so this is dead code in a release; the localStorage opt-in of Utilities/dev.ts deliberately doesn't count.
 *  Items and rooms that bar photos still apply. */
const skipsPhotoPermissions = () => typeof LSCG_DEV !== "undefined" && !!LSCG_DEV;

/** Whether a photo of `target` may leave the game: yourself always; others only if they've allowed it. Without LSCG,
 *  or on a version without the setting, the answer is no. Where only their friend list could say, it's what their game
 *  answered when asked (see settlePhotoAccess), and no until it has. */
export function canSendPhotoOf(target: Character): boolean {
    if (target.IsPlayer() || skipsPhotoPermissions()) return true;
    const theirs = (target as OtherCharacter).LSCG?.PhotoArtModule;
    const decision = photoDecision(target, theirs, Player.MemberNumber!, ServerChatRoomGetAllowItem(Player, target));
    return decision === "ask" ? knownPhotoAccess(target.MemberNumber!, rulesKey(theirs)) ?? false : decision;
}

/** Whether `target`'s game is yet to say if you may send photos of them. */
export function photoAccessPending(target: Character): boolean {
    if (target.IsPlayer() || skipsPhotoPermissions()) return false;
    const theirs = (target as OtherCharacter).LSCG?.PhotoArtModule;
    return photoDecision(target, theirs, Player.MemberNumber!, ServerChatRoomGetAllowItem(Player, target)) === "ask"
        && knownPhotoAccess(target.MemberNumber!, rulesKey(theirs)) === undefined;
}

/** Whether you may send photos of `target`, asking their game first where only it can say. */
export function settlePhotoAccess(target: Character): Promise<boolean> {
    if (!photoAccessPending(target)) return Promise.resolve(canSendPhotoOf(target));
    return askPhotoAccess(target, rulesKey((target as OtherCharacter).LSCG?.PhotoArtModule));
}

/** Your own game's answer, when someone asks whether they may send photos of you: by your own settings, friend list included. */
export function photoAccessFor(sender: Character): boolean {
    const own = Player.LSCG?.PhotoArtModule as PhotoRules | undefined;
    const id = sender.MemberNumber ?? -1;
    const decision = photoDecision(Player, own, id, ServerChatRoomGetAllowItem(sender, Player));
    return decision === "ask" ? Player.FriendList?.includes(id) ?? false : decision;
}


/** `what` is the themed thing found, or for another reason a whole sentence of its own. */
export const barredReason = (what: string) => what.startsWith("Photolab ") ? what : `Photolab doesn't send photos with age-play or school themes (${what}).`;

/** Why a photo with this in it may not leave the game now: an item or room that bars it, or someone in it who hasn't allowed it. */
export function whyNot(barred: string | undefined, who: number[]): string | null {
    if (barred) return barredReason(barred);
    if (!DialogCanTakePhotos()) return "This room doesn't allow photos.";
    for (const id of who) {
        const target = id === Player.MemberNumber ? Player : getCharacter(id);
        if (!target) return "They've left the room, so their photo can't be sent.";
        if (photoAccessPending(target)) {
            void settlePhotoAccess(target);
            return `Checking with ${CharacterNickname(target)}'s game whether photos of them may be sent. Try again in a moment.`;
        }
        if (!canSendPhotoOf(target)) return `${CharacterNickname(target)} doesn't allow photos of them to be sent outside the game.`;
    }
    return null;
}
