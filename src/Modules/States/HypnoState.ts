import { BaseState } from "./BaseState";
import { ICONS, LSCG_SendLocal, SendAction, getRandomInt, hookFunction, setOrIgnoreBlush, settingsSave } from "utils";
import { getModule } from "modules";
import { HypnoModule } from "Modules/hypno";
import { HypnoSettingsModel } from "Settings/Models/hypno";
import { ModuleCategory } from "Settings/setting_definitions";
import { StateModule } from "Modules/states";

export class HypnoState extends BaseState {
    Type: LSCGState = "hypnotized";

    Icon(C: OtherCharacter): string {
        return ICONS.HYPNO;
    }
    Label(C: OtherCharacter): string {
        return "Hypnotized";
    }

    get hypnoSettings(): HypnoSettingsModel {
        return getModule<HypnoModule>("HypnoModule").settings;
    }

    constructor(stateModule: StateModule) {
        super(stateModule);
        this.Restrictions.Speech = "true";
        this.Restrictions.Walk = "whenImmersive";
        this.Restrictions.Wardrobe = "true";
        this.Restrictions.Eyes = "true";
        if (DialogSelfMenuSelected === "Expression" && DialogSelfMenuMapping.Expression.C?.IsPlayer()) {
            // Refresh the expression pannel upon modifying the `Emoticon`, `Walk` or `Eyes` restrictions
            DialogSelfMenuMapping.Expression.Reload();
        }
    }

    Init() {
        hookFunction("Player.HasTints", 4, (args, next) => {
            if (!this.StateModule.Enabled || !Player.ImmersionSettings?.AllowTints)
                return next(args);
            if (this.Active) return true;
            return next(args);
        }, ModuleCategory.States);

        hookFunction("Player.GetTints", 4, (args, next) => {
            if (!this.StateModule.Enabled || !Player.ImmersionSettings?.AllowTints)
                return next(args);
            if (this.Active) return [{r: 148, g: 0, b: 211, a: 0.4}];
            return next(args);
        }, ModuleCategory.States);

        hookFunction("Player.GetBlurLevel", 4, (args, next) => {
            if (!this.StateModule.Enabled || !Player.GraphicsSettings?.AllowBlur)
                return next(args);
            if (this.Active) return 3;
            return next(args);
        }, ModuleCategory.States);

        if (!this.config.activatedAt) {
            this.config.activatedAt = 0;
            this.config.recoveredAt = 0;
        }
    }

    Activate(memberNumber?: number, duration?: number, emote?: boolean): BaseState {
        if (!this.Active) {
            super.Activate(memberNumber, duration, emote);
            this.SaveExistingEyes();
            this.SetHypnotizedFace();
            getModule<HypnoModule>("HypnoModule")?.onTranceChanged();
        }
        return this;
    }

    Recover(emote?: boolean) {
        if (this.Active) {
            if (emote) SendAction("%NAME% blinks and returns to %POSSESSIVE% senses.");
            this.ResetEyes();
            super.Recover(false);
            getModule<HypnoModule>("HypnoModule")?.onTranceChanged();
        }
        return this;
    }

    RoomSync() {
        this.IdleEmote();
    }

    SpeechBlock() {
        this.IdleEmote();
    }

    _hornyCheck: number = 0; // when the next arousal tick is due
    _hornyInterval: number = 30000; // 30s horny ticks
    Tick(now: number) {
        if (now >= this._hornyCheck) {
            this._hornyCheck = now + this._hornyInterval;
            this.ArousalTick();
        }
        super.Tick(now);
    }

    // Emote Strings
    hypnoBlockStrings = [
        "%NAME%'s eyelids flutter as a thought tries to enter %POSSESSIVE% blank mind...",
        "%NAME% sways weakly in %POSSESSIVE% place, drifting peacefully...",
        "%NAME% trembles as something deep and forgotten fails to resurface...",
        "%NAME% moans softly as %PRONOUN% drops even deeper into trance...",
        "%NAME% quivers, patiently awaiting something to fill %POSSESSIVE% empty head...",
        "%NAME% stares blankly, %POSSESSIVE% mind open and suggestible...",
        "%NAME%'s eyelids flutter gently, awaiting a command...",
        "%NAME% trembles with a quiet moan as %PRONOUN% yearns to obey...",
    ];

    allowSpeechStrings = [
        "%NAME% groans softly as %PRONOUN% is allowed speech once more...",
        "%NAME% gasps quietly as %POSSESSIVE% mind can suddenly form sentences once again...",
        "%NAME% furrows %POSSESSIVE% brow briefly, words returning to %INTENSIVE%",
    ];

    blockSpeechStrings = [
        "%NAME% moans quietly as %PRONOUN% slips back down under trance...",
        "%NAME%'s eyelids flutter gently as %PRONOUN% slumps back into silence...",
        "%NAME%'s mouth falls silent once again...",
    ];

    IdleEmote() {
        if (this.Active)
            SendAction(this.hypnoBlockStrings[getRandomInt(this.hypnoBlockStrings.length)]);
    }

    // Hypnosis Handling
    SetHypnotizedFace() {
        if (this.Active) {
            setOrIgnoreBlush("Medium");
            CharacterSetFacialExpression(Player, "Fluids", "DroolLow");
            CharacterSetFacialExpression(Player, "Mouth", null);
            this.SetHypnoEyes();
            ChatRoomCharacterUpdate(Player);
        }
    }

    SaveExistingEyes() {
        if (!this.extensions["existingEye1Name"]) {
            this.extensions["existingEye1Name"] = InventoryGet(Player, "Eyes")?.Asset.Name;
            this.extensions["existingEye1Color"] = InventoryGet(Player, "Eyes")?.Color;
            this.extensions["existingEye2Name"] = InventoryGet(Player, "Eyes2")?.Asset.Name;
            this.extensions["existingEye2Color"] = InventoryGet(Player, "Eyes2")?.Color;
            this.extensions["existingEyeExpression"] = WardrobeGetExpression(Player)?.Eyes ?? null;
        }
        settingsSave();
    }

    SetHypnoEyes() {
        const hypnoSettings = getModule<HypnoModule>("HypnoModule")?.settings;
        let eyeAsset1 = AssetGet("Female3DCG", "Eyes", "Eyes" + (hypnoSettings.hypnoEyeType ?? 9));
        if (!eyeAsset1)
            eyeAsset1 = AssetGet("Female3DCG", "Eyes", "Eyes9")!;

            let eyeAsset2 = AssetGet("Female3DCG", "Eyes2", "Eyes" + (hypnoSettings.hypnoEyeType ?? 9));
        if (!eyeAsset2)
            eyeAsset2 = AssetGet("Female3DCG", "Eyes", "Eyes9")!;

        const eyes1Old = InventoryGet(Player, "Eyes");
        const eyes2Old = InventoryGet(Player, "Eyes2");

        const hypnoEyeColors = hypnoSettings.hypnoEyeColor?.split(",").map((x) => x.trim()) as undefined | BCColor[];
        const eyes1New = AppearanceItem.fromAsset(eyeAsset1, {
            color: hypnoEyeColors ?? "#A2A2A2",
            property: eyes1Old?.Asset === eyeAsset1 ? eyes1Old.Property : undefined,
        });
        const eyes2New = AppearanceItem.fromAsset(eyeAsset2, {
            color: hypnoEyeColors ?? "#A2A2A2",
            property: eyes2Old?.Asset === eyeAsset2 ? eyes2Old.Property : undefined,
        });
        InventoryWearItems(Player, [eyes1New, eyes2New]);

        CharacterSetFacialExpression(Player, "Eyes", "Dazed");
        CharacterSetFacialExpression(Player, "Eyebrows", "Lowered");
        ChatRoomCharacterUpdate(Player);
    }

    ResetEyes() {
        const eyeName1 = this.extensions["existingEye1Name"];
        const eyeName2 = this.extensions["existingEye2Name"];
        const eyeAsset1 = (typeof eyeName1 === "string" ? AssetGet("Female3DCG", "Eyes", eyeName1) : null) ?? AssetGet("Female3DCG", "Eyes", "Eyes5")!;
        const eyeAsset2 = (typeof eyeName2 === "string" ? AssetGet("Female3DCG", "Eyes2", eyeName2) : null) ?? AssetGet("Female3DCG", "Eyes2", "Eyes5")!;

        const eyes1Old = InventoryGet(Player, "Eyes");
        const eyes2Old = InventoryGet(Player, "Eyes2");
        const eyes1New = AppearanceItem.fromAsset(eyeAsset1, {
            color: this.extensions["existingEye1Color"] as undefined | ItemColor,
            property: eyeAsset1 === eyes1Old?.Asset ? eyes1Old.Property : undefined,
        });
        const eyes2New = AppearanceItem.fromAsset(eyeAsset2, {
            color: this.extensions["existingEye2Color"] as undefined | ItemColor,
            property: eyeAsset2 === eyes2Old?.Asset ? eyes2Old.Property : undefined,
        });
        InventoryWearItems(Player, [eyes1New, eyes2New]);

        const expression = this.extensions["existingEyeExpression"];
        CharacterSetFacialExpression(Player, "Eyes", typeof expression === "string" ? this.extensions["existingEyeExpression"] as ExpressionName : null);

        delete this.extensions["existingEye1Name"];
        delete this.extensions["existingEye1Color"];
        delete this.extensions["existingEye2Name"];
        delete this.extensions["existingEye2Color"];

        settingsSave();
        ChatRoomCharacterUpdate(Player);
    }

    ArousalTick() {
        if (this.Active && this.hypnoSettings.enableArousal) {
            const progress = Math.min(99, (Player.ArousalSettings?.Progress ?? 0) + 5);
            ActivitySetArousal(Player, progress);
        }
    }

    AllowSpeech() {
        if (this.Active && this.Restrictions.Speech != "false") {
            this.Restrictions.Speech = "false";
            SendAction(this.allowSpeechStrings[getRandomInt(this.allowSpeechStrings.length)]);
        }
    }

    PreventSpeech() {
        if (this.Active && this.Restrictions.Speech != "true") {
            this.Restrictions.Speech = "true";
            SendAction(this.blockSpeechStrings[getRandomInt(this.blockSpeechStrings.length)]);
        }
    }
}
