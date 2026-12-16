// Whether a photo of someone may leave the game, where only their own game can say. A friend list isn't shared with the room,
// so for someone who lets their friends send photos of them, the photographer's game asks theirs, which checks its own settings
// and answers yes or no: the list itself never leaves their game. Each answer is kept until what they've shared about who may
// send photos changes. No answer in time counts as no, kept a little while so a photo doesn't ask again and again.
//
// The photographer's game is still what sends the photo, so this makes the decision right, not enforceable: a modified client
// could ignore a no, as it could ignore any other check made on its side.

import { sendLSCGCommand } from "utils";

/** How long to wait for their game to answer before taking it as no. */
export const ASK_TIMEOUT_MS = 4000;
/** How long no answer is kept as no, before asking again. */
const UNANSWERED_FOR_MS = 60_000;

interface Answer { allowed: boolean; key: string; until?: number }
interface Question { key: string; promise: Promise<boolean>; settle: (allowed: boolean) => void }

/** By member number: what they said, and for what settings of theirs. */
const answers = new Map<number, Answer>();
const questions = new Map<number, Question>();

/** What they said about photos of them while their settings were `key`, if they've said, and it still holds. */
export function knownPhotoAccess(id: number, key: string): boolean | undefined {
    const answer = answers.get(id);
    if (!answer || answer.key !== key) return undefined;
    if (answer.until !== undefined && Date.now() > answer.until) {
        answers.delete(id);
        return undefined;
    }
    return answer.allowed;
}

/** Asks their game whether you may send photos of them, once for any number of callers, unless it has already said. */
export function askPhotoAccess(target: Character, key: string): Promise<boolean> {
    const id = target.MemberNumber ?? -1;
    const known = knownPhotoAccess(id, key);
    if (known !== undefined) return Promise.resolve(known);
    const open = questions.get(id);
    if (open && open.key === key) return open.promise;

    let resolve!: (allowed: boolean) => void;
    const promise = new Promise<boolean>(done => { resolve = done; });
    const question: Question = { key, promise, settle: () => undefined };
    const timer = setTimeout(() => {
        if (questions.get(id) !== question) return;
        questions.delete(id);
        answers.set(id, { allowed: false, key, until: Date.now() + UNANSWERED_FOR_MS });
        resolve(false);
    }, ASK_TIMEOUT_MS);
    question.settle = allowed => {
        clearTimeout(timer);
        questions.delete(id);
        answers.set(id, { allowed, key });
        resolve(allowed);
    };
    questions.set(id, question);
    sendLSCGCommand(target, "photo-access");
    return promise;
}

/** Their game's answer. Only from someone who was asked, and only a yes or a no: anything else is ignored. */
export function answeredPhotoAccess(from: number, allowed: unknown): void {
    const question = questions.get(from);
    if (question && typeof allowed === "boolean") question.settle(allowed);
}

/** Forgets every answer, and stops waiting for any. */
export function forgetPhotoAccess(): void {
    for (const question of [...questions.values()]) question.settle(false);
    answers.clear();
}
