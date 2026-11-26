import type { DetailedHTMLProps, HTMLAttributes } from "react";

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "pz-shell": DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & { app?: string };
    }
  }
}

export type ProjectZIssueDraft = {
  source_app: string;
  source_issue_id: string;
  source_url?: string;
  kind?: string;
  severity?: string;
  title?: string;
  context?: Record<string, string | undefined>;
  steps?: string[];
  expected?: string;
  actual?: string;
  data?: Record<string, unknown>;
};

export type PzReportResult = {
  ref: string;
  created: boolean;
  issue: { id: string; summary: string; description: string; status: string };
  tracking_file_id: string | null;
  row_id: string | null;
  winston_url: string;
};

declare global {
  interface Window {
    pzReport?: {
      open(
        draft: ProjectZIssueDraft,
        options?: {
          fieldValue?: (column: string, issue: ProjectZIssueDraft) => string | undefined;
          onSent?: (result: PzReportResult) => unknown;
        },
      ): Promise<PzReportResult | null>;
    };
  }
}
