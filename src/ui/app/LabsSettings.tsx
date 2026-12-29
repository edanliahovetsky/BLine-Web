import { useId, useState } from "react";
import { detectEnvironmentCapabilities } from "../../env/capabilities";
import {
  labsFeatures,
  type LabsFeature,
  type LabsFeatureId,
} from "../../labs/features";
import {
  createLabsFeedbackUrl,
  openDesktopBugReport,
} from "../../platform/bugReport";
import { setLabsFeature, useLabsFeature } from "../../state/labsStore";
import { SwitchInput } from "../controls";
import "./LabsSettings.css";

export function LabsSettings() {
  return (
    <section className="config-dialog__section">
      <h2>Labs</h2>
      <p className="labs-settings__intro">
        Unfinished features you can try early. They may change, break or go
        away.
      </p>
      <div className="config-dialog__section-body">
        {labsFeatures.map((feature) => (
          <LabsFeatureRow key={feature.id} feature={feature} />
        ))}
      </div>
    </section>
  );
}

function LabsFeatureRow({ feature }: { feature: LabsFeature<LabsFeatureId> }) {
  const on = useLabsFeature(feature.id);
  const switchId = useId();
  const descriptionId = useId();
  const [linkFailed, setLinkFailed] = useState(false);
  const { shell } = detectEnvironmentCapabilities();
  const feedbackUrl = createLabsFeedbackUrl(feature.name, {
    ...__BLINE_BUILD__,
    shell,
    userAgent: navigator.userAgent,
  });
  return (
    <div className="config-row config-row--switch labs-feature">
      <label className="config-row__copy" htmlFor={switchId}>
        <span className="config-row__label">{feature.name}</span>
        <small id={descriptionId}>{feature.description}</small>
      </label>
      <SwitchInput
        id={switchId}
        ariaLabel={feature.name}
        aria-describedby={descriptionId}
        checked={on}
        onChange={(checked) => setLabsFeature(feature.id, checked)}
      />
      <a
        className="labs-feature__feedback"
        href={feedbackUrl}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`Give feedback on ${feature.name}`}
        onClick={(event) => {
          if (shell !== "tauri") return;
          event.preventDefault();
          setLinkFailed(false);
          void openDesktopBugReport(feedbackUrl).catch(() =>
            setLinkFailed(true),
          );
        }}
      >
        Give feedback
      </a>
      {linkFailed ? (
        <p className="config-dialog__error labs-feature__error" role="alert">
          Could not open your browser. Leave feedback at
          github.com/edanliahovetsky/BLine-Web/issues
        </p>
      ) : null}
    </div>
  );
}
