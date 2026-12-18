/** The shell every modal dialog of the mod shares: made, put in a root, shown over everything, and taken out again when it's closed.
 *  What's in it, and how it looks, is the caller's own. What the game is to hear of it is chosen here, as it differs between them. */
export interface ModalOptions {
    /** Read out for screen readers. */
    label: string;
    /** The dialog's own class, which its styles hang on. */
    class: string;
    /** Where it goes in the page; the body if none is given. A settings screen's own root keeps its scoped styles on it. */
    root?: Element;
    /** Keys typed in it are not for the game, which listens for them on the whole page. */
    isolateKeys?: boolean;
    /** A click on the dimmed game behind it closes it. */
    backdropCloses?: boolean;
}

export interface Modal {
    dialog: HTMLDialogElement;
    /** Puts it in the page and shows it. Call it once what's in it is built. */
    show(): void;
    /** Safe to call again, or when it was never shown. */
    close(): void;
}

export function createModal({ label, class: className, root, isolateKeys, backdropCloses }: ModalOptions): Modal {
    const dialog = document.createElement("dialog");
    dialog.className = className;
    dialog.setAttribute("aria-label", label);
    dialog.addEventListener("close", () => dialog.remove());
    if (isolateKeys) dialog.addEventListener("keydown", event => event.stopPropagation());
    if (backdropCloses) dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
    return {
        dialog,
        show() {
            (root ?? document.body).append(dialog);
            dialog.showModal();
        },
        close() {
            if (dialog.open) dialog.close();
        },
    };
}
