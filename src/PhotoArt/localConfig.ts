// Keys, endpoints and workflows, kept in this browser only: never in Player.LSCG, so not in the account's server
// data, exports or room messages. Keys and the addresses they're sent to stay together, so importing settings can't
// point a saved key somewhere else. Any other script on the page can still read localStorage.
import type { PhotoBackend } from "Settings/Models/photoArt";
import { ContentLevel } from "./describe";
import { BackendConfig, BACKENDS } from "./providers";
import { SHARE_DEFAULTS, ShareConfig } from "./share";

type Stored = Partial<Record<PhotoBackend, BackendConfig>>;

const storageKey = () => `LSCG_${Player.MemberNumber}_PhotoArt`;

function load(): Stored {
    try {
        return JSON.parse(localStorage.getItem(storageKey()) ?? "{}") ?? {};
    } catch {
        return {};
    }
}

/** The backend's saved values over its defaults. */
export function backendConfig(backend: PhotoBackend): BackendConfig {
    return { ...BACKENDS[backend].defaults, ...load()[backend] };
}

/** An empty value goes back to the default. */
export function setBackendValue<K extends keyof BackendConfig>(backend: PhotoBackend, field: K, value: BackendConfig[K]): void {
    const stored = load();
    const config: BackendConfig = { ...stored[backend], [field]: value };
    if (value === "" || value === undefined) delete config[field];
    stored[backend] = config;
    localStorage.setItem(storageKey(), JSON.stringify(stored));
}

const shareKey = () => `LSCG_${Player.MemberNumber}_PhotoShare`;

function loadShare(): ShareConfig {
    try {
        return JSON.parse(localStorage.getItem(shareKey()) ?? "{}") ?? {};
    } catch {
        return {};
    }
}

/** Where photos are uploaded to share them: the saved values over the defaults. Its address and key stay together here too. */
export function shareConfig(): ShareConfig {
    return { ...SHARE_DEFAULTS, ...loadShare() };
}

/** An empty value goes back to the default. */
export function setShareValue<K extends keyof ShareConfig>(field: K, value: ShareConfig[K]): void {
    const stored = loadShare();
    if (value === "" || value === undefined || value === SHARE_DEFAULTS[field]) delete stored[field];
    else stored[field] = value;
    localStorage.setItem(shareKey(), JSON.stringify(stored));
}

export function contentLimit(backend: PhotoBackend): ContentLevel {
    const info = BACKENDS[backend];
    return Math.min(info.maxLimit, backendConfig(backend).limit ?? info.defaultLimit);
}
