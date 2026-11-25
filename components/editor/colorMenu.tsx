"use client";

import { useComponentsContext, useEditorState, usePortalElement, useUIMode, useBlockNoteEditor } from "@blocknote/react";
import { useState } from "react";
import { NATIVE_TEXT_COLORS } from "@/lib/domain/designCatalog";
import { maxSchema, type MaxEditorType } from "./blocks";

type Color = (typeof NATIVE_TEXT_COLORS)[number];
type ColorKind = "text" | "background";
type ColorChoice = { kind: ColorKind; color: Color };
const LAST_COLOR_KEY = "max:last-block-color";
let unsavedColor: ColorChoice | undefined;

export function lastBlockColor(): ColorChoice | undefined {
  if (unsavedColor) return unsavedColor;
  try {
    const [kind, name] = (localStorage.getItem(LAST_COLOR_KEY) ?? "").split(":");
    const color = NATIVE_TEXT_COLORS.find((value) => value === name);
    if ((kind === "text" || kind === "background") && color) return { kind, color };
  } catch {
    return undefined;
  }
}

type Block = NonNullable<ReturnType<MaxEditorType["getBlock"]>>;

export function applyBlockColor(editor: MaxEditorType, blocks: Block[], choice: ColorChoice) {
  const prop = choice.kind === "text" ? "textColor" : "backgroundColor";
  const supported = blocks.filter((block) => prop in block.props);
  if (!supported.length) return false;
  editor.transact(() => {
    for (const block of supported) editor.updateBlock(block, { props: { [prop]: choice.color } });
  });
  try {
    localStorage.setItem(LAST_COLOR_KEY, `${choice.kind}:${choice.color}`);
    unsavedColor = undefined;
  } catch {
    unsavedColor = choice;
  }
  return true;
}

function ColorSwatch({ kind, color }: { kind: ColorKind; color: string }) {
  return (
    <span className="lx-color-swatch" aria-hidden
      data-text-color={kind === "text" ? color : undefined}
      data-background-color={kind === "background" ? color : undefined}>
      {kind === "text" ? "A" : null}
    </span>
  );
}

export function ColorOptions({ active, onPick, blockColors = false }: {
  active: Record<ColorKind, string | undefined>;
  onPick: (choice: ColorChoice) => void;
  blockColors?: boolean;
}) {
  const Components = useComponentsContext()!;
  const { Item, Label } = Components.Generic.Menu;
  const [last, setLast] = useState(() => blockColors ? lastBlockColor() : undefined);

  const row = (choice: ColorChoice) => {
    const { kind, color } = choice;
    return (
      <Item key={`${kind}-${color}`} className="bn-menu-item lx-color-option"
        icon={<ColorSwatch kind={kind} color={color} />}
        checked={active[kind] === color}
        onClick={() => {
          onPick(choice);
          if (blockColors) setLast(lastBlockColor());
        }}>
        {color[0].toUpperCase() + color.slice(1)} {kind}
      </Item>
    );
  };

  return (
    <>
      {last && active[last.kind] !== undefined && <>
        <Label className="lx-color-label">Last used</Label>
        {row(last)}
      </>}
      {active.text !== undefined && <>
        <Label className="lx-color-label">Text color</Label>
        {NATIVE_TEXT_COLORS.map((color) => row({ kind: "text", color }))}
      </>}
      {active.background !== undefined && <>
        <Label className="lx-color-label">Background color</Label>
        {NATIVE_TEXT_COLORS.map((color) => row({ kind: "background", color }))}
      </>}
    </>
  );
}

export function InlineColorButton() {
  const Components = useComponentsContext()!;
  const { Root, Trigger, Dropdown } = Components.Generic.Menu;
  const portalElement = usePortalElement();
  const mode = useUIMode();
  const editor = useBlockNoteEditor(maxSchema);
  const styles = useEditorState({
    editor,
    selector: ({ editor }) => {
      const blocks = editor.getSelection()?.blocks ?? [editor.getTextCursorPosition().block];
      return editor.isEditable && blocks.some((block) => Array.isArray(block.content)) ? editor.getActiveStyles() : undefined;
    },
  });
  if (!styles) return null;
  const text = typeof styles.textColor === "string" ? styles.textColor : "default";
  const background = typeof styles.backgroundColor === "string" ? styles.backgroundColor : "default";

  return (
    <Root portalElement={portalElement} preventFocusOnOpen={mode === "mobile"}>
      <Trigger>
        <Components.FormattingToolbar.Button className="bn-button" label="Color" mainTooltip="Color"
          icon={<ColorSwatch kind="text" color={text} />} />
      </Trigger>
      <Dropdown className="bn-menu-dropdown bn-color-picker-dropdown lx-color-menu">
        <ColorOptions active={{ text, background }}
          onPick={({ kind, color }) => {
            const style = kind === "text" ? { textColor: color } : { backgroundColor: color };
            if (color === "default") editor.removeStyles(style);
            else editor.addStyles(style);
            editor.focus();
          }} />
      </Dropdown>
    </Root>
  );
}
