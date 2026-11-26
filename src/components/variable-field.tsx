import {
  useId,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import { Braces } from "lucide-react";
import { cn } from "@/lib/utils";
import { BUILT_IN_VARIABLES, isSecretKey, type ProjectVariable } from "@/lib/projectVariables";

type SuggestionRange = { start: number; end: number; query: string };

// innerText returns the masked bullets under -webkit-text-security, so secret fields read textContent.
function readText(el: HTMLElement, secret: boolean) {
  return secret ? (el.textContent ?? "") : el.innerText;
}

function caretOffset(root: HTMLElement) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return root.innerText.length;
  const range = selection.getRangeAt(0).cloneRange();
  range.selectNodeContents(root);
  range.setEnd(selection.focusNode ?? root, selection.focusOffset);
  return range.toString().length;
}

function placeCaret(root: HTMLElement, requestedOffset: number) {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let remaining = requestedOffset;
  let node = walker.nextNode();
  while (node) {
    const length = node.textContent?.length ?? 0;
    if (remaining <= length) {
      range.setStart(node, remaining);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
      return;
    }
    remaining -= length;
    node = walker.nextNode();
  }
  range.selectNodeContents(root);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
}

function suggestionAt(value: string, caret: number): SuggestionRange | null {
  const match = value.slice(0, caret).match(/{{\s*([^{}]*)$/);
  if (!match) return null;
  return {
    start: caret - match[0].length,
    end: caret,
    query: match[1].trim(),
  };
}

function writeHighlightedValue(
  root: HTMLElement,
  value: string,
  variables: ProjectVariable[],
) {
  const byKey = new Map<string, ProjectVariable>([
    // Built-ins show their description: the value itself is invisible.
    ...BUILT_IN_VARIABLES.map((variable) => [variable.key, { ...variable, value: variable.description }] as const),
    ...variables.map((variable) => [variable.key, variable] as const),
  ]);
  const expression = /{{\s*([^{}]+?)\s*}}/g;
  let cursor = 0;
  let match: RegExpExecArray | null;
  root.replaceChildren();
  while ((match = expression.exec(value))) {
    if (match.index > cursor) {
      root.append(document.createTextNode(value.slice(cursor, match.index)));
    }
    const key = match[1].trim();
    const variable = byKey.get(key);
    const token = document.createElement("span");
    const environment = variable?.enabled ? variable.environment : undefined;
    token.className = cn(
      "variable-token rounded-sm px-0.5 font-medium",
      environment
        ? ""
        : variable?.enabled
          ? "bg-violet-500/15 text-violet-600 dark:text-violet-300"
          : "bg-red-500/10 text-red-500 dark:text-red-400",
    );
    // Values the active environment supplies take its color.
    if (environment) Object.assign(token.style, { color: environment.color, backgroundColor: `${environment.color}1f` });
    token.title = variable?.enabled
      ? isSecretKey(variable.key)
        ? "Secret (hidden)"
        : environment
          ? `${variable.value} (from ${environment.name})`
          : variable.value
      : `Undefined or disabled project variable: ${key}`;
    token.spellcheck = false;
    token.textContent = match[0];
    root.append(token);
    cursor = expression.lastIndex;
  }
  if (cursor < value.length) {
    root.append(document.createTextNode(value.slice(cursor)));
  }
}

export function VariableField({
  value,
  onChange,
  variables,
  placeholder,
  ariaLabel,
  className,
  containerClassName,
  multiline = false,
  readOnly = false,
  disabled = false,
  secret = false,
  onEnter,
}: {
  value: string;
  onChange: (value: string) => void;
  variables: ProjectVariable[];
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  containerClassName?: string;
  multiline?: boolean;
  readOnly?: boolean;
  disabled?: boolean;
  secret?: boolean;
  onEnter?: () => void;
}) {
  const listboxId = useId();
  const editorRef = useRef<HTMLDivElement>(null);
  const lastInputValue = useRef(value);
  const lastRenderedVariables = useRef<ProjectVariable[] | null>(null);
  const highlightFrame = useRef<number | null>(null);
  const [activeRange, setActiveRange] = useState<SuggestionRange | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const enabledVariables = useMemo(
    () => variables.filter((variable) => variable.enabled),
    [variables],
  );
  const suggestions = useMemo(() => {
    if (!activeRange) return [];
    const query = activeRange.query.toLowerCase();
    return enabledVariables
      .filter((variable) => variable.key.toLowerCase().includes(query))
      .sort((a, b) => {
        const aStarts = a.key.toLowerCase().startsWith(query) ? 0 : 1;
        const bStarts = b.key.toLowerCase().startsWith(query) ? 0 : 1;
        return aStarts - bStarts || a.key.localeCompare(b.key);
      });
  }, [activeRange, enabledVariables]);

  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const variablesChanged = lastRenderedVariables.current !== variables;
    if (
      document.activeElement === editor &&
      value === lastInputValue.current &&
      !variablesChanged
    ) {
      return;
    }
    const offset =
      document.activeElement === editor ? caretOffset(editor) : value.length;
    writeHighlightedValue(editor, value, variables);
    // The DOM now shows `value`: a later programmatic value equal to the last typed text must still repaint.
    lastInputValue.current = value;
    lastRenderedVariables.current = variables;
    if (document.activeElement === editor) placeCaret(editor, offset);
  }, [value, variables]);

  const refreshSuggestions = (nextValue: string, caret: number) => {
    const nextRange = suggestionAt(nextValue, caret);
    setActiveRange(nextRange);
    setSelectedIndex(0);
  };

  const chooseSuggestion = (variable: ProjectVariable) => {
    if (!activeRange) return;
    const token = `{{${variable.key}}}`;
    const currentValue = editorRef.current ? readText(editorRef.current, secret) : value;
    const nextValue =
      currentValue.slice(0, activeRange.start) +
      token +
      currentValue.slice(activeRange.end);
    const nextCaret = activeRange.start + token.length;
    const editor = editorRef.current;
    if (editor) {
      writeHighlightedValue(editor, nextValue, variables);
      lastRenderedVariables.current = variables;
      editor.focus();
      placeCaret(editor, nextCaret);
    }
    lastInputValue.current = nextValue;
    setActiveRange(null);
    onChange(nextValue);
  };

  useEffect(
    () => () => {
      if (highlightFrame.current != null) {
        cancelAnimationFrame(highlightFrame.current);
      }
    },
    [],
  );

  const handleInput = () => {
    const editor = editorRef.current;
    if (!editor) return;
    const text = readText(editor, secret);
    const nextValue = multiline
      ? text === "\n"
        ? ""
        : text
      : text.replace(/\n/g, "");
    const nextCaret = caretOffset(editor);
    lastInputValue.current = nextValue;
    refreshSuggestions(nextValue, nextCaret);
    onChange(nextValue);
    if (highlightFrame.current != null) {
      cancelAnimationFrame(highlightFrame.current);
    }
    highlightFrame.current = requestAnimationFrame(() => {
      const currentEditor = editorRef.current;
      if (!currentEditor || document.activeElement !== currentEditor) return;
      const currentText = readText(currentEditor, secret);
      const currentValue = multiline
        ? currentText === "\n"
          ? ""
          : currentText
        : currentText.replace(/\n/g, "");
      const currentCaret = caretOffset(currentEditor);
      writeHighlightedValue(currentEditor, currentValue, variables);
      lastRenderedVariables.current = variables;
      placeCaret(currentEditor, currentCaret);
    });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (activeRange && suggestions.length > 0) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const direction = event.key === "ArrowDown" ? 1 : -1;
        setSelectedIndex(
          (current) =>
            (current + direction + suggestions.length) % suggestions.length,
        );
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        chooseSuggestion(suggestions[selectedIndex]);
        return;
      }
    }
    if (event.key === "Escape" && activeRange) {
      event.preventDefault();
      setActiveRange(null);
      return;
    }
    if (!multiline && event.key === "Enter") {
      event.preventDefault();
      onEnter?.();
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    event.preventDefault();
    document.execCommand(
      "insertText",
      false,
      event.clipboardData.getData("text/plain"),
    );
  };

  return (
    <div className={cn("relative min-w-0", containerClassName)}>
      <div
        ref={editorRef}
        role="textbox"
        aria-label={ariaLabel}
        aria-multiline={multiline}
        aria-autocomplete="list"
        aria-controls={activeRange ? listboxId : undefined}
        aria-expanded={activeRange != null}
        aria-activedescendant={
          activeRange && suggestions[selectedIndex]
            ? `${listboxId}-${selectedIndex}`
            : undefined
        }
        contentEditable={!readOnly && !disabled}
        suppressContentEditableWarning
        data-placeholder={placeholder}
        data-empty={value.length === 0 ? "true" : "false"}
        onInput={handleInput}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        onClick={() => {
          const editor = editorRef.current;
          if (editor) refreshSuggestions(value, caretOffset(editor));
        }}
        onBlur={() => window.setTimeout(() => setActiveRange(null), 100)}
        className={cn(
          "variable-field box-border w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-sm leading-5 shadow-xs outline-none transition-[color,box-shadow]",
          "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
          multiline
            ? "min-h-16 overflow-auto whitespace-pre-wrap py-2"
            : "variable-field-single-line h-9 whitespace-nowrap",
          (readOnly || disabled) &&
            "pointer-events-none cursor-not-allowed opacity-50",
          secret && "variable-field-secret",
          className,
        )}
      />

      {activeRange && (
        <div
          id={listboxId}
          role="listbox"
          aria-label="Project variables"
          className={cn(
            "absolute z-50 max-h-56 min-w-64 overflow-y-auto rounded-lg border border-zinc-700 bg-zinc-950 p-1 shadow-xl",
            multiline
              ? "bottom-2 left-2 right-2"
              : "left-0 top-full mt-1 w-full",
          )}
        >
          {suggestions.length > 0 ? (
            suggestions.map((variable, index) => (
              <button
                id={`${listboxId}-${index}`}
                key={variable.key}
                type="button"
                role="option"
                aria-selected={index === selectedIndex}
                className={cn(
                  "flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs",
                  index === selectedIndex
                    ? "bg-violet-500/20 text-violet-200"
                    : "text-zinc-300 hover:bg-zinc-800",
                )}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => chooseSuggestion(variable)}
              >
                <Braces className="h-3.5 w-3.5 shrink-0 text-violet-400" />
                <span className="shrink-0 font-mono font-medium">
                  {variable.key}
                </span>
                <span className="min-w-0 flex-1 truncate text-right font-mono text-zinc-500">
                  {isSecretKey(variable.key) ? "••••••••" : variable.value || "(empty)"}
                </span>
              </button>
            ))
          ) : (
            <div className="px-3 py-2 text-xs text-zinc-500">
              {enabledVariables.length === 0
                ? "No enabled variables in this project"
                : `No variables match “${activeRange.query}”`}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
