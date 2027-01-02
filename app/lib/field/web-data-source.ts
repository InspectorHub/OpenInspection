import type { EditorData, FieldDataSource, SessionInfo } from "@core/field-ui/data-source";
import { copyPhotosWeb, createWebMediaUploader } from "./web-uploader";
import { webMediaStore } from "./web-media-store";
import { webCollabConnector } from "./web-collab";
import { webSessionInfo, type SessionContextLike, type SessionLoaderBits } from "./web-session";
import { createWebUrls } from "./web-urls";
import { webIsOnline, webNotify, webOnOnlineChange } from "./web-env";
import { createWebExecute, type WebExecute } from "./web-transport";
import { createWebAiAssist } from "./web-ai-assist";
import { createWebEquipmentCheck } from "./web-equipment-check";
import { createWebNameplateIdentify } from "./web-nameplate-identify";
import { createWebCommentsLibrary } from "./web-comments-library";
import { createWebCostItems } from "./web-cost-items";
import { createWebItemTags } from "./web-item-tags";
import { createWebPrefs } from "./web-prefs";
import { createWebPublishReadiness } from "./web-publish-readiness";
import { createWebVideo } from "./web-video";
import { createWebMediaPool } from "./web-media-pool";
import { createWebRepairItems } from "./web-repair-items";
import { createWebTemplateSearch } from "./web-template-search";
import { createWebVersionHistory } from "./web-version-history";
import { onSessionExpired, reportSessionExpired, webSignIn } from "./web-session-expired";

/**
 * What the composed data source reads and calls. Every member is a function, so the host can
 * keep the volatile values (loader data, router handles, session context) behind refs and the
 * data source itself never changes identity.
 */
export interface WebDataSourceParts {
    /** The editor's loader payload, converted; null on a host that has no inspection (template-edit). */
    current: () => EditorData | null;
    sessionBits: () => SessionLoaderBits;
    sessionContext: () => SessionContextLike | null;
    reload: () => void;
    exit: () => void;
    /** Override for tests; defaults to the BFF resource-route transport. */
    transport?: WebExecute;
}

const NO_INSPECTION = "This host has no inspection to read or write.";

/**
 * Compose the web `FieldDataSource`. Nothing browser-only is touched here: the media store opens
 * IndexedDB on first use, `createWebUrls` reads `window` only inside `presenceSocket`, and the
 * online helpers guard themselves.
 */
export function createWebFieldDataSource(parts: WebDataSourceParts): FieldDataSource {
    const realExecute = parts.transport ?? createWebExecute();
    const execute: WebExecute = (inspectionId, cmd, opts) => {
        const current = parts.current();
        if (current === null) {
            return Promise.reject(new Error(`${NO_INSPECTION} Command "${cmd.type}" was not sent.`));
        }
        // Commands that write findings address the report this editor opened;
        // without the id the action would write the primary report instead.
        // A write that carries its own captured destination can run after a
        // report switch, so the currently open report must not retarget it:
        // a restructure carries it on the command (absent means the primary
        // report), the cover/annotation writes in `opts.reportId` (null means
        // the primary report explicitly, absent leaves it to this host).
        const pending = cmd.type === "restructure" || opts?.reportId !== undefined
            ? realExecute(inspectionId, cmd, opts)
            : realExecute(inspectionId, cmd, { ...opts, ...(current.reportId ? { reportId: current.reportId } : {}) });
        // An expired sign-in answers with the fixed decode wording; surface it as the blocking
        // screen, not as one more failed save the inspector can miss.
        return pending.then((res) => {
            if (!res.ok && res.error === "Session expired") reportSessionExpired();
            return res;
        });
    };
    return {
        async load(inspectionId, scope) {
            const current = parts.current();
            if (current === null) throw new Error(`${NO_INSPECTION} Nothing to load.`);
            if (scope === undefined) return current;
            const res = await realExecute(inspectionId, { type: "load-scope", scope }, current.reportId ? { reportId: current.reportId } : undefined);
            if (!res.ok && res.error === "Session expired") reportSessionExpired();
            if (!res.ok) throw new Error(res.error ?? "Could not load this scope.");
            if (!res.data) throw new Error("The scope answer carried no results.");
            return { ...current, results: res.data.results };
        },
        session: (): SessionInfo => webSessionInfo(parts.sessionContext(), parts.sessionBits()),
        execute,
        notify: (message, variant, opts) => webNotify(message, variant, undefined, opts),
        reload: () => parts.reload(),
        // A template change needs a fresh mount (the editor freezes its schema and seeds the collab document
        // from it), which a loader revalidation does not give.
        restartSession: () => window.location.reload(),
        openUrl: (url) => {
            window.open(url, "_blank", "noopener");
        },
        exit: () => parts.exit(),
        auth: { onSessionExpired, signIn: webSignIn },
        isOnline: webIsOnline,
        onOnlineChange: webOnOnlineChange,
        collab: webCollabConnector,
        media: { store: webMediaStore, uploader: createWebMediaUploader, copyPhotos: copyPhotosWeb },
        urls: createWebUrls(),
        resources: {
            prefs: createWebPrefs(),
            video: createWebVideo(),
            commentsLibrary: createWebCommentsLibrary(),
            costItems: createWebCostItems(),
            itemTags: createWebItemTags(),
            aiAssist: createWebAiAssist(),
            equipmentCheck: createWebEquipmentCheck(),
            nameplateIdentify: createWebNameplateIdentify(),
            templateSearch: createWebTemplateSearch(),
            repairItems: createWebRepairItems(),
            mediaPool: createWebMediaPool(),
            versionHistory: createWebVersionHistory(),
            publishReadiness: createWebPublishReadiness(),
        },
        platform: "web",
    };
}
