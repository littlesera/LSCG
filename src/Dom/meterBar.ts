import { DRUG_BAR_DIMENSIONS } from "constants/ui-dimensions";

/** A small vertical meter on the character canvas, filled from the bottom to `ratio` (0-1). Returns whether the mouse is on it. */
export function drawMeterBar(x: number, y: number, zoom: number, ratio: number, color: string): boolean {
	const barZoom = zoom * DRUG_BAR_DIMENSIONS.BAR_ZOOM;
	const width = DRUG_BAR_DIMENSIONS.BAR_WIDTH * barZoom;
	const height = Math.round(DRUG_BAR_DIMENSIONS.BAR_HEIGHT * barZoom);
	const filled = Math.max(0, Math.min(1, ratio));
	DrawRect(x, y, width, height, "Black");
	DrawRect(x, y + Math.round((1 - filled) * DRUG_BAR_DIMENSIONS.BAR_HEIGHT * barZoom), width, Math.round(filled * DRUG_BAR_DIMENSIONS.BAR_HEIGHT * barZoom), color);
	DrawEmptyRect(x, y, width, height, color);
	return MouseIn(x, y, width, height);
}
