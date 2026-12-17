// Captures a character in the room as an appearance for the corpus (see README.md). Paste into the browser console with the
// character in the room, after changing WHO below. The JSON is copied to the clipboard.
//
// Nothing that names or identifies a player is copied: no name, member number, crafted item names or descriptions, or text
// written on items. Give the capture a name by what it shows ("kneeling-gown-wig"), not by whose it is.
(() => {
	const WHO = "name or member number";
	const C = ChatRoomCharacter.find(c => c.Nickname === WHO || c.Name === WHO || String(c.MemberNumber) === WHO);
	if (!C) return console.warn(`${WHO} isn't in the room`);
	// Sets (in each layer's AllowTypes, as BC loads it) don't survive JSON: they're written as arrays.
	const plain = (_key, value) => (value instanceof Set ? [...value] : value);
	// Text written on an item is the player's own words.
	const property = p => p && Object.fromEntries(Object.entries(p).filter(([key]) => !/^Text\d*$/.test(key)));
	const isDrawn = (item, layer) => (C.AppearanceLayers ?? []).some(l => l.Asset === item.Asset && (l.Name ?? null) === (layer.Name ?? null));
	const data = {
		version: 2,
		gameVersion: typeof GameVersion === "string" ? GameVersion : null,
		poses: { draw: C.DrawPose, active: C.ActivePose },
		pronouns: C.GetPronouns?.(),
		heightRatio: C.HeightRatio,
		// The layers BC drew, in the order it drew them: after hiding, option choices and layer-order changes.
		drawnLayers: (C.AppearanceLayers ?? []).map(l => ({
			group: l.Asset?.Group?.Name, item: l.Asset?.Name, layer: l.Name ?? null, priority: l.Priority, opacity: l.Opacity ?? null,
		})),
		items: C.Appearance.map(it => ({
			group: it.Asset.Group.Name, groupLabel: it.Asset.Group.Description, category: it.Asset.Group.Category,
			allowNone: it.Asset.Group.AllowNone, groupPriority: it.Asset.Group.DrawingPriority, groupHide: it.Asset.Group.Hide ?? [],
			name: it.Asset.Name, label: it.Asset.Description,
			visibleByBC: CharacterAppearanceVisible(C, it.Asset.Name, it.Asset.Group.Name),
			assetVisible: it.Asset.Visible, isRestraint: !!it.Asset.IsRestraint, effect: it.Asset.Effect ?? [],
			crafted: !!it.Craft,
			color: it.Color, property: property(it.Property) ?? null,
			hides: it.Asset.Hide ?? [], hidesItems: it.Asset.HideItem ?? [],
			layers: (it.Asset.Layer ?? []).map(l => ({
				name: l.Name ?? null, priority: l.Priority, opacity: l.Opacity, min: l.MinOpacity, max: l.MaxOpacity,
				hasImage: l.HasImage, colorIndex: l.ColorIndex, allowColorize: l.AllowColorize, allowTypes: l.AllowTypes ?? null,
				drawn: isDrawn(it, l),
			})),
		})),
	};
	const json = JSON.stringify(data, plain, "\t");
	if (typeof copy === "function") copy(json); // DevTools' own helper: works while the console has focus
	else navigator.clipboard.writeText(json).catch(() => console.log(json));
	console.log(`Copied ${data.items.length} items and ${data.drawnLayers.length} drawn layers.`);
})();
