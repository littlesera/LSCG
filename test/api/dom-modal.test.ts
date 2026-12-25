// The shell modal dialogs share, on its own: where it goes, when it's taken out, and what the game is let hear of it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createModal } from "Dom/modal";

beforeEach(() => {
	// jsdom has no showModal.
	HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
	HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
		if (!this.hasAttribute("open")) return;
		this.removeAttribute("open");
		this.dispatchEvent(new Event("close"));
	};
});

afterEach(() => {
	document.body.innerHTML = "";
});

describe("createModal", () => {
	it("is nowhere until it's shown, then in the body with its class and label, and open", () => {
		const modal = createModal({ label: "Photo", class: "mine" });
		expect(document.querySelector("dialog")).toBeNull();
		modal.show();
		expect(modal.dialog.parentElement).toBe(document.body);
		expect(modal.dialog.className).toBe("mine");
		expect(modal.dialog.getAttribute("aria-label")).toBe("Photo");
		expect(modal.dialog.open).toBe(true);
	});

	it("goes into the root it's given, which is where its styles are scoped", () => {
		const root = document.body.appendChild(document.createElement("div"));
		const modal = createModal({ label: "Settings", class: "mine", root });
		modal.show();
		expect(modal.dialog.parentElement).toBe(root);
	});

	it("is taken out of the page however it's closed, and closing it again does nothing", () => {
		const first = createModal({ label: "A", class: "a" });
		first.show();
		first.close();
		expect(document.querySelector("dialog")).toBeNull();
		expect(() => first.close()).not.toThrow();

		const second = createModal({ label: "B", class: "b" });
		second.show();
		second.dialog.close(); // by a button or Escape, which close the element itself
		expect(document.querySelector("dialog")).toBeNull();
	});

	it("can be closed before it was shown", () => {
		const modal = createModal({ label: "A", class: "a" });
		expect(() => modal.close()).not.toThrow();
	});

	it.each(["keydown", "keyup", "keypress"])("keeps %s from the game, which listens on the whole page, however deep in the dialog it was typed", type => {
		const heard = vi.fn();
		document.addEventListener(type, heard);
		const modal = createModal({ label: "A", class: "a" });
		const field = modal.dialog.appendChild(document.createElement("input"));
		modal.show();
		field.dispatchEvent(new KeyboardEvent(type, { key: "Escape", bubbles: true, cancelable: true }));
		modal.dialog.dispatchEvent(new KeyboardEvent(type, { key: "a", bubbles: true }));
		expect(heard).not.toHaveBeenCalled();
		document.body.dispatchEvent(new KeyboardEvent(type, { key: "a", bubbles: true }));
		expect(heard).toHaveBeenCalledTimes(1); // it's the dialog that's cut off, not the page
		document.removeEventListener(type, heard);
	});

	it("still lets the dialog's own handlers have the keys, and the browser its default for Escape", () => {
		const modal = createModal({ label: "A", class: "a" });
		const own = vi.fn();
		modal.dialog.addEventListener("keydown", own);
		modal.show();
		const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
		modal.dialog.dispatchEvent(escape);
		expect(own).toHaveBeenCalledTimes(1);
		expect(escape.defaultPrevented).toBe(false);
	});

	it("closes on a click on the backdrop only when asked, and not on a click in what's in it", () => {
		const inside = document.createElement("button");
		const modal = createModal({ label: "A", class: "a", backdropCloses: true });
		modal.dialog.append(inside);
		modal.show();
		inside.click();
		expect(modal.dialog.open).toBe(true);
		modal.dialog.click();
		expect(document.querySelector("dialog")).toBeNull();

		const plain = createModal({ label: "B", class: "b" });
		plain.show();
		plain.dialog.click();
		expect(plain.dialog.open).toBe(true);
	});
});
