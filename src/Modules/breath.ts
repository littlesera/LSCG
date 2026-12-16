// Breath: how much air someone has left, 0-100. The math only; CollarModule owns the state and what happens along the way.

export const BREATH_MAX = 100;

/** Where breath settles at each choke level: a partial choke only wears them down, and only level 4 empties it. */
const BREATH_FLOORS = [BREATH_MAX, BREATH_MAX, 75, 40, 0];

/** Breath at which the struggle gets worse, and at which they start to fade. Empty is fainting. */
export const BREATH_STAGES = { STRUGGLING: 50, FADING: 20 } as const;

/** Below this much air the screen of someone who opted in starts to sway. */
export const BREATH_WOBBLE = 70;
/** How little air it takes for the sway to be at full strength. */
const BREATH_WOBBLE_FULL = 10;

/** How strongly the screen sways, 0-1. */
export function breathWobble(level: number): number {
	return Math.min(1, Math.max(0, (BREATH_WOBBLE - level) / (BREATH_WOBBLE - BREATH_WOBBLE_FULL)));
}

/** Below this much air someone who opted in starts acting erratically. */
export const BREATH_ERRATIC = 40;

/** How long a full breath lasts with the airway closed, however it was closed. */
export const BREATH_HOLD_SECONDS = { MIN: 15, MAX: 300, DEFAULT: 60 } as const;
export const BREATH_RECOVERY_SECONDS = { MIN: 5, MAX: 300, DEFAULT: 30 } as const;

export interface BreathTuning {
	breathHoldSeconds?: number;
	breathRecoverySeconds?: number;
}

/** Where breath is headed, and how fast. */
export interface BreathFlow {
	target: number;
	ratePerSec: number;
}

/** What a wearer publishes to the room: their breath as it was when sent, and their choke level from every source. */
export interface BreathStatus extends BreathFlow {
	level: number;
	choke: number;
}

function clamp(value: unknown, range: { MIN: number, MAX: number, DEFAULT: number }): number {
	return typeof value === "number" && Number.isFinite(value) ? Math.min(range.MAX, Math.max(range.MIN, value)) : range.DEFAULT;
}

export function breathHoldSeconds(tuning: BreathTuning): number {
	return clamp(tuning.breathHoldSeconds, BREATH_HOLD_SECONDS);
}

export function breathFlow(chokeLevel: number, level: number, tuning: BreathTuning): BreathFlow {
	const target = BREATH_FLOORS[Math.min(4, Math.max(0, Math.round(chokeLevel)))] ?? BREATH_MAX;
	if (target >= level)
		return { target, ratePerSec: BREATH_MAX / clamp(tuning.breathRecoverySeconds, BREATH_RECOVERY_SECONDS) };
	return { target, ratePerSec: BREATH_MAX / breathHoldSeconds(tuning) };
}

export function advanceBreath(level: number, flow: BreathFlow, elapsedMs: number): number {
	const step = flow.ratePerSec * Math.max(0, elapsedMs) / 1000;
	const next = level < flow.target ? Math.min(flow.target, level + step) : Math.max(flow.target, level - step);
	// Snap float error to the whole number, so a stage is reached on the second it is due rather than one late
	return Math.abs(next - Math.round(next)) < 1e-6 ? Math.round(next) : next;
}

/** Someone else's breath, carried forward from when their packet arrived. Undefined if they never sent a usable one. */
export function estimateBreath(status: BreathStatus | undefined, receivedAt: number | undefined, now = Date.now()): number | undefined {
	if (!status || ![status.level, status.target, status.ratePerSec].every(Number.isFinite))
		return undefined;
	const level = Math.min(BREATH_MAX, Math.max(0, status.level));
	return receivedAt ? advanceBreath(level, status, now - receivedAt) : level;
}

/** 0 breathing, 1 struggling, 2 fading, 3 out. */
export function breathStage(level: number): number {
	if (level <= 0) return 3;
	if (level <= BREATH_STAGES.FADING) return 2;
	return level <= BREATH_STAGES.STRUGGLING ? 1 : 0;
}

const BLUSH_ORDER: (ExpressionName | null)[] = [null, "Low", "Medium", "High", "VeryHigh", "Extreme", "ShortBreath"];
const CHOKE_BLUSH: (ExpressionName | null)[] = [null, "Low", "Medium", "High", "VeryHigh"];

export function deeperBlush(a: ExpressionName | null, b: ExpressionName | null): ExpressionName | null {
	return BLUSH_ORDER.indexOf(a) >= BLUSH_ORDER.indexOf(b) ? a : b;
}

/** The face colour from how tight the choke is and how much air is gone, whichever shows more. */
export function breathBlush(level: number, chokeLevel: number): ExpressionName | null {
	const starved: ExpressionName | null = level <= 5 ? "Extreme" : level <= 20 ? "VeryHigh" : level <= 40 ? "High" :
		level <= 60 ? "Medium" : level < 80 ? "Low" : null;
	return deeperBlush(starved, CHOKE_BLUSH[Math.min(4, Math.max(0, chokeLevel))] ?? null);
}

/** Breathless speech: catches on the start of words and trails off. Anything in (parentheses) is out of character and left alone. */
export function breathlessStutter(text: string, random: () => number = Math.random): string {
	return text.split(/(\([^)]*\)?)/).map(part => part.startsWith("(") ? part : part.replace(/(?<![\p{L}\p{N}'])\p{L}[\p{L}']*/gu, word => {
		const roll = random();
		if (roll < 0.25)
			return `${word[0]}-${word}`;
		return roll > 0.85 ? `${word}...` : word;
	})).join("");
}

export function breathBlur(level: number): number {
	return level <= 20 ? 6 : level <= 40 ? 4 : level <= 60 ? 2 : level < 80 ? 1 : 0;
}

export function breathDarkness(level: number): number {
	return level <= 20 ? 0.6 : level <= 40 ? 0.35 : level <= 60 ? 0.2 : level < 80 ? 0.1 : 0;
}

/** How badly breathing trouble hampers someone, on the choke level's 0-4 scale: the choke, or the air they're still missing. */
export function breathImpairment(chokeLevel: number, level: number): number {
	const winded = level <= 20 ? 3 : level <= 50 ? 2 : level < 80 ? 1 : 0;
	return Math.max(winded, Math.min(4, Math.max(0, chokeLevel || 0)));
}
