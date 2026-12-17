// Asks for the passphrase that opens the keys saved with the account, for a browser that has none yet.
import { h } from "tsx-dom";

export interface UnlockPrompt {
    title: string;
    message: string;
    /** Rejects with why if the passphrase is wrong. */
    unlock(passphrase: string): Promise<void>;
    unlocked(): void;
    /** A second way out, under Unlock. */
    other?: { label: string; run(): void }[];
}

export function askPassphrase({ title, message, unlock, unlocked, other = [] }: UnlockPrompt): HTMLDialogElement {
    const dialog = <dialog class="lscg-photo-viewer lscg-photo-unlock" aria-label={title} /> as HTMLDialogElement;
    const input = <input type="password" autocomplete="off" aria-label="Passphrase" placeholder="Passphrase" /> as HTMLInputElement;
    const note = <div class="lscg-photo-note" role="status" /> as HTMLElement;
    const go = <button type="button" class="lscg-photo-button" onClick={() => submit()}>Unlock</button> as HTMLButtonElement;
    const submit = () => {
        go.disabled = true;
        note.textContent = "Unlocking\u2026";
        unlock(input.value).then(() => { dialog.close(); unlocked(); }, (error: unknown) => {
            note.textContent = error instanceof Error ? error.message : "Couldn't unlock it.";
            go.disabled = false;
        });
    };
    input.addEventListener("keydown", event => { if (event.key === "Enter") submit(); });
    // What's typed here is not for the game, which listens for keys on the whole page.
    dialog.addEventListener("keydown", event => event.stopPropagation());
    dialog.append(
        <div class="lscg-photo-header"><b>{title}</b>
            <button type="button" class="lscg-photo-button lscg-photo-icon lscg-photo-icon-close" aria-label="Close" title="Close"
                onClick={() => dialog.close()}>{"\u2715"}</button>
        </div> as HTMLElement,
        <p>{message}</p> as HTMLElement,
        input, go,
        ...other.map(({ label, run }) => <button type="button" class="lscg-photo-button" onClick={() => { run(); dialog.close(); }}>{label}</button> as HTMLElement),
        note,
    );
    dialog.addEventListener("close", () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
    input.focus();
    return dialog;
}
