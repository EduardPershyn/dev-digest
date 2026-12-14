/* RiskAreas — the brief's risks (AC-5, AC-24, AC-25): a severity icon and text label, the
   title, the first file reference as a button that opens it on Files changed, and an
   expander for the explanation. Model text is rendered as text only (NFR-4). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Icon } from "@devdigest/ui";
import type { Risk } from "@devdigest/shared";
import { DEFAULT_KIND_ICON, KIND_ICON, SEVERITY_META } from "../../constants";
import { parseFileRef } from "../../helpers";
import { s } from "../../styles";

interface RiskAreasProps {
  risks: Risk[];
  onOpenFile: (path: string, line: number | null) => void;
}

export function RiskAreas({ risks, onOpenFile }: RiskAreasProps) {
  const t = useTranslations("brief");
  return (
    <section aria-label={t("block.riskAreas")}>
      <div style={s.blockTitle}>
        <Icon.AlertTriangle size={13} />
        {t("block.riskAreas")}
      </div>
      {risks.length === 0 ? (
        <div style={s.muted}>{t("noRisks")}</div>
      ) : (
        <ul style={s.list}>
          {risks.map((risk, i) => (
            <RiskRow key={`${i}-${risk.title}`} risk={risk} onOpenFile={onOpenFile} />
          ))}
        </ul>
      )}
    </section>
  );
}

function RiskRow({ risk, onOpenFile }: { risk: Risk; onOpenFile: RiskAreasProps["onOpenFile"] }) {
  const t = useTranslations("brief");
  const [open, setOpen] = React.useState(false);
  const meta = SEVERITY_META[risk.severity];
  const SevIcon = Icon[meta.icon];
  const KindIcon = Icon[KIND_ICON[risk.kind.toLowerCase()] ?? DEFAULT_KIND_ICON];
  const firstRef = risk.file_refs[0];
  const ref = firstRef ? parseFileRef(firstRef) : null;
  const explanationId = React.useId();

  return (
    <li style={s.riskRow}>
      <div style={s.riskHead}>
        <SevIcon size={15} style={{ color: meta.c }} aria-hidden data-severity={risk.severity} />
        <Badge color={meta.c} bg={meta.bg}>
          {t(`severity.${risk.severity}`)}
        </Badge>
        <KindIcon size={13} style={{ color: "var(--text-muted)" }} aria-hidden />
        <span style={s.riskTitle}>{risk.title}</span>
      </div>
      <div style={s.riskHead}>
        {firstRef && ref && (
          <button
            type="button"
            style={s.linkButton}
            onClick={() => onOpenFile(ref.path, ref.line)}
          >
            {firstRef}
          </button>
        )}
        <button
          type="button"
          style={s.textButton}
          aria-expanded={open}
          aria-controls={explanationId}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? <Icon.ChevronDown size={12} /> : <Icon.ChevronRight size={12} />}
          {open ? t("hideExplanation") : t("showExplanation")}
        </button>
      </div>
      {open && (
        <p id={explanationId} style={s.explanation}>
          {risk.explanation}
        </p>
      )}
    </li>
  );
}
