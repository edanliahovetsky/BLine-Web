import { useEffect, useId, useState } from "react";
import {
  builtInFieldDefinitions,
  fieldCoordinateLengthMeters,
  fieldCoordinateWidthMeters,
  resolveUserFieldDefinition,
  type FieldBackgroundEntry,
} from "../../core/field/fieldConfig";
import {
  fieldCenterPose,
  type FieldFrameAnswer,
  type FieldSize,
  type RecordedField,
  type UnstatedFieldFrame,
  type UnstatedFrameExample,
} from "../../core/io/fieldFrame";
import type {
  FieldFrameConversion,
  FieldFrameRequest,
} from "../../platform/projectIo";
import { selectedFieldBackgroundForProject } from "../../userData";
import { ActionButton, CloseButton } from "../controls";
import { DropdownSelectControl } from "../controls/DropdownSelectControl";
import { useDialogFocusTrap } from "./useDialogFocusTrap";
import "./ProjectDialogs.css";
import "./FieldFrameDialogs.css";

export function FieldFrameQuestionDialog({
  fieldBackgrounds,
  request,
  onAnswer,
}: {
  fieldBackgrounds: readonly FieldBackgroundEntry[];
  request: FieldFrameRequest;
  onAnswer(answer: FieldFrameAnswer | null): void;
}) {
  const id = useId();
  const dialogRef = useDialogFocusTrap<HTMLFormElement>();
  const [frame, setFrame] = useState<FieldFrameAnswer["frame"] | null>(null);
  const [confirmedChoice, setConfirmedChoice] = useState<string | null>(null);
  const fields = drawnFields(fieldBackgrounds, request.recordedField);
  const [fieldId, setFieldId] = useState(() => knownField(request, fields));
  const field = fields.find(({ value }) => value === fieldId)?.size;
  const choice = `${frame}:${fieldId}`;
  const offField =
    frame === "field-center"
      ? !fields.some(({ size }) => fitsCentered(request.range, size))
      : frame === "blue-corner" && field
        ? !fitsFromCorner(request.range, field)
        : false;
  const given: FieldFrameAnswer | null =
    frame === "field-center"
      ? { frame }
      : frame === "blue-corner" && field
        ? { frame, field }
        : null;
  const answer = offField && confirmedChoice !== choice ? null : given;

  useEffect(() => {
    dialogRef.current?.querySelector<HTMLInputElement>("input")?.focus();
  }, [dialogRef]);

  return (
    <div className="config-dialog-backdrop" role="presentation">
      <form
        ref={dialogRef}
        className="project-dialog field-frame-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-message`}
        data-testid="field-frame-question"
        onKeyDown={(event) => {
          if (event.key === "Escape" && !event.defaultPrevented) {
            event.preventDefault();
            event.stopPropagation();
            onAnswer(null);
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (answer) onAnswer(answer);
        }}
      >
        <header className="project-dialog__header">
          <h2 id={`${id}-title`}>Where is X 0, Y 0 in these paths?</h2>
          <CloseButton ariaLabel="Not now" onClick={() => onAnswer(null)} />
        </header>
        <div className="project-dialog__body">
          <p id={`${id}-message`}>
            WPILib 2027 moved the field origin from the blue corner to the
            center. “{request.sourceName}” doesn’t say which one it uses.
          </p>
          <fieldset className="field-frame-dialog__choices">
            <legend>Paths measured from</legend>
            <label>
              <input
                type="radio"
                name={`${id}-frame`}
                checked={frame === "blue-corner"}
                onChange={() => setFrame("blue-corner")}
              />
              <span>
                <strong>The blue corner</strong>
                Drawn for 2026 or earlier. BLine converts the numbers; the paths
                stay in the same place on the field.
              </span>
            </label>
            <label>
              <input
                type="radio"
                name={`${id}-frame`}
                checked={frame === "field-center"}
                onChange={() => setFrame("field-center")}
              />
              <span>
                <strong>The center of the field</strong>
                Someone already converted them by hand. BLine keeps every
                number.
              </span>
            </label>
          </fieldset>
          {frame === "blue-corner" ? (
            <div className="project-dialog__field">
              <span>Field they were drawn on</span>
              <DropdownSelectControl
                ariaLabel="Field they were drawn on"
                options={fields}
                placeholder="Choose a field"
                value={fieldId}
                onChange={setFieldId}
              />
            </div>
          ) : null}
          {frame === "field-center" ? (
            <p>
              <strong>Still have the original files?</strong> Convert those here
              instead. In files converted by hand, a 180° turn can go the wrong
              way on red.
            </p>
          ) : null}
          {offField ? (
            <label className="field-frame-dialog__warning">
              <input
                type="checkbox"
                checked={confirmedChoice === choice}
                onChange={(event) =>
                  setConfirmedChoice(event.target.checked ? choice : null)
                }
              />
              <span>
                <strong>Some points would be off the field.</strong>
                {frame === "field-center"
                  ? "These may still be blue corner numbers. Check this box to keep them anyway."
                  : "These may already be center numbers. Check this box to convert them anyway."}
              </span>
            </label>
          ) : null}
          {given && request.example ? (
            <FrameExample example={request.example} answer={given} />
          ) : null}
          <p className="field-frame-dialog__aside">
            Is your robot code still on 2026 BLine? Choose Not now and keep
            using the 2026 editor. Nothing changes here.
          </p>
        </div>
        <footer className="project-dialog__footer">
          <ActionButton onClick={() => onAnswer(null)}>Not now</ActionButton>
          <ActionButton type="submit" tone="primary" disabled={!answer}>
            {frame === "field-center" ? "Keep numbers" : "Convert paths"}
          </ActionButton>
        </footer>
      </form>
    </div>
  );
}

export function FieldFrameNotice({
  conversion: { answer, original, request },
  onClose,
  onDownloadOriginal,
}: {
  conversion: FieldFrameConversion;
  onClose(): void;
  onDownloadOriginal(storageId: string): void;
}) {
  const id = useId();
  const dialogRef = useDialogFocusTrap<HTMLElement>();
  const converted = answer.frame === "blue-corner";
  useEffect(() => {
    dialogRef.current
      ?.querySelector<HTMLButtonElement>(".bline-control-button--primary")
      ?.focus();
  }, [dialogRef]);

  return (
    <div className="config-dialog-backdrop" role="presentation">
      <section
        ref={dialogRef}
        className="project-dialog field-frame-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-message`}
        data-testid="field-frame-notice"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }
        }}
      >
        <header className="project-dialog__header">
          <h2 id={`${id}-title`}>
            {converted
              ? `${pathCountLabel(request.pathCount)} converted for 2027`
              : `${pathCountLabel(request.pathCount)} marked as 2027`}
          </h2>
          <CloseButton ariaLabel="Close" onClick={onClose} />
        </header>
        <div className="project-dialog__body">
          <p id={`${id}-message`}>
            {converted
              ? "X and Y now start at the center of the field, +X points toward blue, and headings turned 180°. The paths are in the same place on the field."
              : "No numbers changed. BLine won’t ask about these paths again."}
          </p>
          {converted && request.example ? (
            <FrameExample example={request.example} answer={answer} />
          ) : null}
          <p>
            {original.kind === "browser"
              ? "This browser kept the original. You can also download it later from File > Import / Export."
              : original.kind === "folder"
                ? "The original files are in:"
                : "The file you imported is unchanged."}
          </p>
          {original.kind === "folder" ? (
            <code className="field-frame-dialog__path">
              {original.directoryPath}
            </code>
          ) : null}
          <p>
            <strong>Picked the wrong answer?</strong>{" "}
            {original.kind === "browser"
              ? "Download the original and unzip it if it’s a .zip. Import it from File > Import / Export, then choose again."
              : original.kind === "folder"
                ? "Delete project.json from the project folder and copy those files back. Then open the project again and choose again."
                : "Import the file again and choose again."}
          </p>
          <p>
            <strong>Don’t open these files in older editors.</strong> Older
            BLine Web versions and BLine-GUI can show the paths empty, and
            saving there erases them. The robot needs BLine-Lib for 2027.
          </p>
        </div>
        <footer className="project-dialog__footer">
          {original.kind === "browser" ? (
            <ActionButton
              onClick={() => onDownloadOriginal(original.storageId)}
            >
              Download original
            </ActionButton>
          ) : null}
          <ActionButton tone="primary" onClick={onClose}>
            Done
          </ActionButton>
        </footer>
      </section>
    </div>
  );
}

function FrameExample({
  answer,
  example,
}: {
  answer: FieldFrameAnswer;
  example: UnstatedFrameExample;
}) {
  const before = poseLabel(example.pose);
  const after =
    answer.frame === "blue-corner"
      ? poseLabel(fieldCenterPose(example.pose, answer.field))
      : before;
  return (
    <dl className="field-frame-dialog__example">
      <div>
        <dt>{fileLabel(example.name)}, first point</dt>
        <dd>{before}</dd>
      </div>
      <div>
        <dt>{answer.frame === "blue-corner" ? "Becomes" : "Stays"}</dt>
        <dd>{after}</dd>
      </div>
    </dl>
  );
}

interface DrawnField {
  value: string;
  label: string;
  size: FieldSize;
}

function drawnFields(
  fieldBackgrounds: readonly FieldBackgroundEntry[],
  { customFields, gridSize }: RecordedField,
): DrawnField[] {
  const known = [...builtInFieldDefinitions, ...fieldBackgrounds].map(
    ({ id }) => {
      const { geometry, label } = resolveUserFieldDefinition(
        id,
        fieldBackgrounds,
        gridSize ?? undefined,
      );
      return {
        id,
        name: label,
        size: {
          length_meters: fieldCoordinateLengthMeters(geometry),
          width_meters: fieldCoordinateWidthMeters(geometry),
        },
      };
    },
  );
  const recorded = customFields.filter(
    ({ id }) => !known.some((field) => field.id === id),
  );
  return [...recorded, ...known].map(({ id, name, size }) => ({
    value: id,
    label: `${name} (${size.length_meters.toFixed(2)} × ${size.width_meters.toFixed(2)} m)`,
    size,
  }));
}

function knownField(
  { recordedField: { fieldId }, storedProjectId }: FieldFrameRequest,
  fields: readonly DrawnField[],
): string | null {
  const selected =
    storedProjectId && selectedFieldBackgroundForProject(storedProjectId);
  return (
    [selected, fieldId].find((id) =>
      fields.some(({ value }) => value === id),
    ) ?? null
  );
}

function fitsCentered(
  { x_meters, y_meters }: UnstatedFieldFrame["range"],
  { length_meters, width_meters }: FieldSize,
): boolean {
  const fits = ({ min, max }: { min: number; max: number }, size: number) =>
    Math.max(-min, max) <= size / 2 + 0.01;
  return fits(x_meters, length_meters) && fits(y_meters, width_meters);
}

function fitsFromCorner(
  { x_meters, y_meters }: UnstatedFieldFrame["range"],
  { length_meters, width_meters }: FieldSize,
): boolean {
  const fits = ({ min, max }: { min: number; max: number }, size: number) =>
    min >= -slightlyOffFieldMeters && max <= size + slightlyOffFieldMeters;
  return fits(x_meters, length_meters) && fits(y_meters, width_meters);
}

const slightlyOffFieldMeters = 0.25;

function pathCountLabel(count: number): string {
  if (count === 0) return "Linked targets";
  return count === 1 ? "1 path" : `${count} paths`;
}

function fileLabel(name: string): string {
  return (
    name
      .split("/")
      .at(-1)
      ?.replace(/\.json$/i, "") || name
  );
}

function poseLabel(pose: {
  x_meters: number;
  y_meters: number;
  rotation_radians: number;
}): string {
  const degrees = (pose.rotation_radians * 180) / Math.PI;
  return `X ${fixed(pose.x_meters, 2)}, Y ${fixed(pose.y_meters, 2)}, ${fixed(degrees, 0)}°`;
}

function fixed(value: number, digits: number): string {
  const scale = 10 ** digits;
  const rounded =
    (Math.sign(value) * Math.round(Math.abs(value) * scale)) / scale;
  const text = rounded.toFixed(digits);
  return Number(text) === 0 ? text.replace("-", "") : text;
}
