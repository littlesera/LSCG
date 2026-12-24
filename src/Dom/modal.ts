/** The shell every modal dialog of the mod shares: made, put in a root, shown over everything, and taken out again when it's closed.
 *  What's in it, and how it looks, is the caller's own. The game hears none of the keys typed in it: it listens for them on the whole
 *  page, and would act on them (its own shortcuts, and Escape, which it takes for leaving its own dialog) behind the dimmed screen,
 *  and by taking Escape would keep the dialog from closing. */
export interface ModalOptions {
    /** Read out for screen readers. */
    label: string;
    /** The dialog's own class, which its styles hang on. */
    class: string;
    /** Where it goes in the page; the body if none is given. A settings screen's own root keeps its scoped styles on it. */
    root?: Element;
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

export function createModal({ label, class: className, root, backdropCloses }: ModalOptions): Modal {
    const dialog = document.createElement("dialog");
    dialog.className = className;
    dialog.setAttribute("aria-label", label);
    dialog.addEventListener("close", () => dialog.remove());
    // Stopped on the dialog, after what's in it has had them, so Escape still closes it and what's typed still goes into its fields.
    for (const type of ["keydown", "keyup", "keypress"]) dialog.addEventListener(type, event => event.stopPropagation());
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
