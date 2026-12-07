import { useEffect, useRef } from "react";
import { useSearchParams } from "react-router";
import { pushToast } from "./useToast";
import { m } from "~/paraglide/messages";

/**
 * #513 — toast once when landing on an inspection just created.
 *
 * The create action redirects to the editor or the hub with `?created=1`;
 * the redirect alone used to be the whole confirmation. The toast fires
 * once per landing and the param is stripped (replace, so Back still works)
 * so a refresh does not re-toast.
 */
export function useCreatedToast() {
    const [searchParams, setSearchParams] = useSearchParams();
    const fired = useRef(false);

    useEffect(() => {
        if (fired.current || searchParams.get("created") !== "1") return;
        fired.current = true;
        pushToast({ message: m.inspections_created_toast(), variant: "success", durationMs: 6000 });
        const next = new URLSearchParams(searchParams);
        next.delete("created");
        setSearchParams(next, { replace: true });
    }, [searchParams, setSearchParams]);
}
