import { useEffect, useRef } from "react";
import { useSearchParams } from "react-router";
import { shouldAutoOpenSendReport } from "~/lib/hub-access";

/**
 * The publish receipt's "Send report" lands on the hub as `?send=1`: open
 * the send dialog once, then take the parameter back out of the address so
 * a refresh, a back navigation or closing the dialog does not reopen it. A
 * viewer who may not send (or a report not yet published) just gets the
 * page, with the parameter removed all the same.
 */
export function useSendReportParam(args: {
  canSendReport: boolean;
  reportPublished: boolean;
  openSendReport: () => void;
}): void {
  const { canSendReport, reportPublished, openSendReport } = args;
  const [searchParams, setSearchParams] = useSearchParams();
  const handled = useRef(false);
  useEffect(() => {
    if (handled.current) return;
    const sendParam = searchParams.get("send");
    if (sendParam === null) return;
    handled.current = true;
    if (shouldAutoOpenSendReport({ sendParam, canSendReport, reportPublished })) {
      openSendReport();
    }
    const next = new URLSearchParams(searchParams);
    next.delete("send");
    setSearchParams(next, { replace: true, preventScrollReset: true });
  }, [searchParams, setSearchParams, canSendReport, reportPublished, openSendReport]);
}
