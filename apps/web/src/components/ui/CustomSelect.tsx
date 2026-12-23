import React, {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, LoaderCircle, Search, X } from "lucide-react";

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
  disabled?: boolean;
}

export interface CustomSelectProps<T extends string = string> {
  options: SelectOption<T>[];
  value: T | "";
  onChange: (value: T) => void;
  placeholder?: string;
  label?: string;
  id?: string;
  name?: string;
  ariaLabel?: string;
  disabled?: boolean;
  loading?: boolean;
  loadingText?: string;
  error?: string;
  required?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyText?: string;
  size?: "sm" | "md";
  className?: string;
  triggerClassName?: string;
}

interface DropdownPosition {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  panelMaxHeight: number;
  listMaxHeight: number;
  placement: "bottom" | "top";
}

const VIEWPORT_PADDING = 8;
const PANEL_GAP = 6;
const DEFAULT_MAX_HEIGHT = 240;
const FALLBACK_SEARCH_HEADER_HEIGHT = 53;

export function CustomSelect<T extends string = string>({
  options,
  value,
  onChange,
  placeholder = "Pilih...",
  label,
  id,
  name,
  ariaLabel,
  disabled = false,
  loading = false,
  loadingText = "Memuat...",
  error,
  required = false,
  searchable = false,
  searchPlaceholder = "Cari pilihan...",
  emptyText = "Tidak ada pilihan ditemukan",
  size = "md",
  className = "",
  triggerClassName = "",
}: CustomSelectProps<T>) {
  const generatedId = useId();
  const triggerId = id ?? `edw-select-${generatedId}`;
  const labelId = `${triggerId}-label`;
  const listboxId = `${triggerId}-listbox`;
  const errorId = `${triggerId}-error`;

  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const [position, setPosition] = useState<DropdownPosition | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const portalRef = useRef<HTMLDivElement>(null);
  const searchHeaderRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<(HTMLDivElement | null)[]>([]);

  const isDisabled = disabled || loading;
  const effectiveIsOpen = isOpen && !isDisabled;

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value],
  );

  const filteredOptions = useMemo(() => {
    if (!searchable) return options;
    const query = searchQuery.trim().toLowerCase();
    if (!query) return options;
    return options.filter((opt) => {
      const labelMatch = opt.label.toLowerCase().includes(query);
      const descMatch = opt.description?.toLowerCase().includes(query) ?? false;
      return labelMatch || descMatch;
    });
  }, [options, searchable, searchQuery]);

  const safeHighlightedIndex = useMemo(() => {
    if (!effectiveIsOpen || filteredOptions.length === 0) return -1;
    if (
      highlightedIndex >= 0 &&
      highlightedIndex < filteredOptions.length &&
      !filteredOptions[highlightedIndex]?.disabled
    ) {
      return highlightedIndex;
    }
    return filteredOptions.findIndex((opt) => !opt.disabled);
  }, [effectiveIsOpen, filteredOptions, highlightedIndex]);

  const findNextEnabledIndex = useCallback(
    (startIndex: number, direction: 1 | -1): number => {
      const len = filteredOptions.length;
      if (len === 0) return -1;

      const baseIndex =
        startIndex >= 0 && startIndex < len
          ? startIndex
          : direction === 1
            ? -1
            : 0;

      let index = baseIndex;
      for (let i = 0; i < len; i += 1) {
        index = (index + direction + len) % len;
        if (!filteredOptions[index]?.disabled) {
          return index;
        }
      }
      return -1;
    },
    [filteredOptions],
  );

  const findFirstEnabledIndex = useCallback((): number => {
    return filteredOptions.findIndex((opt) => !opt.disabled);
  }, [filteredOptions]);

  const findLastEnabledIndex = useCallback((): number => {
    for (let i = filteredOptions.length - 1; i >= 0; i -= 1) {
      if (!filteredOptions[i]?.disabled) return i;
    }
    return -1;
  }, [filteredOptions]);

  const updatePosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    if (!triggerEl) return;

    const rect = triggerEl.getBoundingClientRect();
    const viewportHeight = window.innerHeight;
    const viewportWidth = window.innerWidth;

    const spaceBelow = Math.max(
      0,
      viewportHeight - rect.bottom - VIEWPORT_PADDING - PANEL_GAP,
    );
    const spaceAbove = Math.max(
      0,
      rect.top - VIEWPORT_PADDING - PANEL_GAP,
    );
    const searchHeight = searchable
      ? (searchHeaderRef.current?.offsetHeight ?? FALLBACK_SEARCH_HEADER_HEIGHT)
      : 0;
    const desiredHeight = DEFAULT_MAX_HEIGHT + searchHeight;

    const openUpward =
      spaceBelow < Math.min(desiredHeight, 220) && spaceAbove > spaceBelow;
    const availableSpace = openUpward ? spaceAbove : spaceBelow;
    const listMaxHeight = Math.max(
      0,
      Math.min(DEFAULT_MAX_HEIGHT, availableSpace - searchHeight),
    );
    const panelMaxHeight = Math.max(
      0,
      Math.min(desiredHeight, availableSpace),
    );

    const width = Math.max(
      0,
      Math.min(rect.width, viewportWidth - VIEWPORT_PADDING * 2),
    );
    const maxLeft = Math.max(
      VIEWPORT_PADDING,
      viewportWidth - width - VIEWPORT_PADDING,
    );
    const left = Math.max(VIEWPORT_PADDING, Math.min(rect.left, maxLeft));

    if (openUpward) {
      setPosition({
        bottom: viewportHeight - rect.top + PANEL_GAP,
        left,
        width,
        panelMaxHeight,
        listMaxHeight,
        placement: "top",
      });
    } else {
      setPosition({
        top: rect.bottom + PANEL_GAP,
        left,
        width,
        panelMaxHeight,
        listMaxHeight,
        placement: "bottom",
      });
    }
  }, [searchable]);

  const closeDropdown = useCallback((restoreFocus = false) => {
    setIsOpen(false);
    setSearchQuery("");
    setHighlightedIndex(-1);
    if (restoreFocus) {
      requestAnimationFrame(() => {
        triggerRef.current?.focus();
      });
    }
  }, []);

  const openDropdown = useCallback(
    (initialMode: "selected" | "first" | "last" = "selected") => {
      if (isDisabled) return;

      setIsOpen(true);

      let nextIndex = -1;
      if (initialMode === "selected" && value !== "") {
        const selectedIdx = options.findIndex(
          (opt) => opt.value === value && !opt.disabled,
        );
        if (selectedIdx >= 0) nextIndex = selectedIdx;
      }
      if (nextIndex === -1 && initialMode === "last") {
        for (let i = options.length - 1; i >= 0; i -= 1) {
          if (!options[i]?.disabled) {
            nextIndex = i;
            break;
          }
        }
      }
      if (nextIndex === -1) {
        nextIndex = options.findIndex((opt) => !opt.disabled);
      }

      setHighlightedIndex(nextIndex);
    },
    [isDisabled, options, value],
  );

  const handleSelectOption = useCallback(
    (option: SelectOption<T>) => {
      if (option.disabled) return;
      onChange(option.value);
      closeDropdown(true);
    },
    [onChange, closeDropdown],
  );

  // Recalculate position when opened and on scroll/resize
  useLayoutEffect(() => {
    if (!effectiveIsOpen) return;
    updatePosition();

    const handleScrollOrResize = () => updatePosition();
    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize);

    return () => {
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize);
    };
  }, [effectiveIsOpen, updatePosition]);

  // Focus search input when opening in searchable mode
  useEffect(() => {
    if (effectiveIsOpen && searchable) {
      requestAnimationFrame(() => {
        searchInputRef.current?.focus();
      });
    }
  }, [effectiveIsOpen, searchable]);

  // Scroll highlighted option into view
  useEffect(() => {
    if (!effectiveIsOpen || safeHighlightedIndex < 0) return;
    optionRefs.current[safeHighlightedIndex]?.scrollIntoView({
      block: "nearest",
    });
  }, [effectiveIsOpen, safeHighlightedIndex]);

  // Close when clicking outside container & portal
  useEffect(() => {
    if (!effectiveIsOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        containerRef.current?.contains(target) ||
        portalRef.current?.contains(target)
      ) {
        return;
      }
      closeDropdown(false);
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [effectiveIsOpen, closeDropdown]);

  const handleKeyboardNavigation = (
    event: React.KeyboardEvent<HTMLButtonElement | HTMLInputElement>,
    isSearchInput: boolean,
  ) => {
    if (isDisabled) return;

    switch (event.key) {
      case "ArrowDown": {
        event.preventDefault();
        if (!effectiveIsOpen) {
          openDropdown("first");
        } else {
          setHighlightedIndex(findNextEnabledIndex(safeHighlightedIndex, 1));
        }
        break;
      }
      case "ArrowUp": {
        event.preventDefault();
        if (!effectiveIsOpen) {
          openDropdown("last");
        } else {
          setHighlightedIndex(
            safeHighlightedIndex < 0
              ? findLastEnabledIndex()
              : findNextEnabledIndex(safeHighlightedIndex, -1),
          );
        }
        break;
      }
      case "Home": {
        if (effectiveIsOpen && (!isSearchInput || event.ctrlKey)) {
          event.preventDefault();
          setHighlightedIndex(findFirstEnabledIndex());
        }
        break;
      }
      case "End": {
        if (effectiveIsOpen && (!isSearchInput || event.ctrlKey)) {
          event.preventDefault();
          setHighlightedIndex(findLastEnabledIndex());
        }
        break;
      }
      case "Enter": {
        if (!effectiveIsOpen) {
          event.preventDefault();
          openDropdown("selected");
        } else if (
          safeHighlightedIndex >= 0 &&
          filteredOptions[safeHighlightedIndex] &&
          !filteredOptions[safeHighlightedIndex].disabled
        ) {
          event.preventDefault();
          handleSelectOption(filteredOptions[safeHighlightedIndex]);
        }
        break;
      }
      case " ": {
        if (!isSearchInput) {
          event.preventDefault();
          if (!effectiveIsOpen) {
            openDropdown("selected");
          } else if (
            safeHighlightedIndex >= 0 &&
            filteredOptions[safeHighlightedIndex] &&
            !filteredOptions[safeHighlightedIndex].disabled
          ) {
            handleSelectOption(filteredOptions[safeHighlightedIndex]);
          }
        }
        break;
      }
      case "Escape": {
        if (effectiveIsOpen) {
          event.preventDefault();
          event.stopPropagation();
          closeDropdown(true);
        }
        break;
      }
      case "Tab": {
        if (effectiveIsOpen) {
          // If focus is inside the portaled search input, move focus back to
          // trigger synchronously without preventDefault so normal Tab / Shift+Tab
          // continues relative to the trigger instead of jumping to document.body end.
          if (isSearchInput) {
            triggerRef.current?.focus();
          }
          closeDropdown(false);
        }
        break;
      }
      default:
        break;
    }
  };

  const sizeClasses =
    size === "sm" ? "px-3 py-2 text-sm rounded-lg" : "px-3.5 py-2.5 text-sm rounded-xl";

  const activeDescendantId =
    effectiveIsOpen &&
    safeHighlightedIndex >= 0 &&
    filteredOptions[safeHighlightedIndex]
      ? `${listboxId}-opt-${safeHighlightedIndex}`
      : undefined;

  const displayLabel = loading
    ? loadingText
    : selectedOption
      ? selectedOption.label
      : placeholder;

  const triggerBorderClasses = error
    ? "border-rose-400 focus:border-rose-500 focus:ring-4 focus:ring-rose-500/10"
    : effectiveIsOpen
      ? "border-[#167D8D] ring-4 ring-[#167D8D]/10"
      : "border-slate-200 hover:border-slate-300 focus:border-[#167D8D] focus:ring-4 focus:ring-[#167D8D]/10";

  return (
    <div ref={containerRef} className={`relative w-full ${className}`}>
      {label && (
        <label
          id={labelId}
          htmlFor={triggerId}
          className="mb-1.5 block text-sm font-medium text-[#071B2B]"
        >
          {label}
          {required && <span className="ml-0.5 text-rose-500">*</span>}
        </label>
      )}

      {/* Hidden input preserves FormData submission when `name` is provided.
          Required validation is intentionally NOT placed on a hidden text input
          to avoid unfocusable/confusing native validation tooltips; use `error`
          and explicit form validation state alongside `aria-required`. */}
      {name && (
        <input
          type="hidden"
          name={name}
          value={value}
          disabled={isDisabled}
        />
      )}

      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={effectiveIsOpen}
        aria-controls={effectiveIsOpen ? listboxId : undefined}
        aria-activedescendant={
          effectiveIsOpen && !searchable ? activeDescendantId : undefined
        }
        aria-disabled={isDisabled}
        aria-required={required || undefined}
        aria-invalid={error ? true : undefined}
        aria-label={ariaLabel}
        aria-labelledby={
          !ariaLabel && label ? labelId : undefined
        }
        aria-describedby={error ? errorId : undefined}
        disabled={isDisabled}
        onClick={() => (effectiveIsOpen ? closeDropdown(false) : openDropdown("selected"))}
        onKeyDown={(e) => handleKeyboardNavigation(e, false)}
        className={`flex w-full items-center justify-between gap-2 border bg-white text-left outline-none transition ${sizeClasses} ${triggerBorderClasses} ${
          isDisabled
            ? "cursor-not-allowed bg-slate-100 text-slate-400 hover:border-slate-200"
            : "cursor-pointer"
        } ${triggerClassName}`}
      >
        <span
          className={`min-w-0 flex-1 truncate ${
            loading || !selectedOption ? "text-slate-400" : "text-[#071B2B]"
          }`}
        >
          {displayLabel}
        </span>

        {loading ? (
          <LoaderCircle
            size={16}
            aria-hidden="true"
            className="shrink-0 animate-spin text-[#167D8D]"
          />
        ) : (
          <ChevronDown
            size={16}
            aria-hidden="true"
            className={`shrink-0 text-slate-400 transition-transform duration-200 ${
              effectiveIsOpen ? "rotate-180 text-[#167D8D]" : "rotate-0"
            }`}
          />
        )}
      </button>

      {error && (
        <p id={errorId} role="alert" className="mt-1.5 text-xs text-rose-600">
          {error}
        </p>
      )}

      {effectiveIsOpen &&
        position &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={portalRef}
            style={{
              position: "fixed",
              top: position.top,
              bottom: position.bottom,
              left: position.left,
              width: position.width,
              maxHeight: position.panelMaxHeight,
              zIndex: 9999,
            }}
            className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-[0_12px_32px_rgba(7,27,43,0.12)]"
          >
            {searchable && (
              <div
                ref={searchHeaderRef}
                className="shrink-0 border-b border-slate-100 bg-white p-2"
              >
                <div className="relative flex items-center">
                  <Search
                    size={15}
                    aria-hidden="true"
                    className="pointer-events-none absolute left-2.5 text-slate-400"
                  />
                  <input
                    ref={searchInputRef}
                    type="text"
                    role="combobox"
                    aria-autocomplete="list"
                    aria-expanded={effectiveIsOpen}
                    aria-controls={listboxId}
                    aria-activedescendant={activeDescendantId}
                    value={searchQuery}
                    onChange={(e) => {
                      const nextQuery = e.target.value;
                      setSearchQuery(nextQuery);
                      const trimmed = nextQuery.trim().toLowerCase();
                      const nextFiltered = trimmed
                        ? options.filter(
                            (opt) =>
                              opt.label.toLowerCase().includes(trimmed) ||
                              (opt.description?.toLowerCase().includes(trimmed) ??
                                false),
                          )
                        : options;
                      setHighlightedIndex(
                        nextFiltered.findIndex((opt) => !opt.disabled),
                      );
                    }}
                    onKeyDown={(e) => handleKeyboardNavigation(e, true)}
                    placeholder={searchPlaceholder}
                    aria-label={searchPlaceholder}
                    className="w-full rounded-lg border border-slate-200 bg-[#EEEEEE]/40 py-1.5 pl-8 pr-7 text-sm text-[#071B2B] outline-none transition placeholder:text-slate-400 focus:border-[#167D8D] focus:bg-white focus:ring-2 focus:ring-[#167D8D]/15"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setSearchQuery("");
                        setHighlightedIndex(
                          options.findIndex((opt) => !opt.disabled),
                        );
                        searchInputRef.current?.focus();
                      }}
                      aria-label="Hapus pencarian"
                      className="absolute right-2 rounded p-0.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
              </div>
            )}

            <div
              id={listboxId}
              role="listbox"
              aria-label={ariaLabel ?? label ?? placeholder}
              style={{ maxHeight: position.listMaxHeight }}
              className="min-h-0 flex-1 overflow-y-auto p-1.5"
            >
              {filteredOptions.length === 0 ? (
                <div className="px-3 py-6 text-center text-sm text-slate-400">
                  {emptyText}
                </div>
              ) : (
                filteredOptions.map((option, index) => {
                  const isSelected = option.value === value;
                  const isHighlighted = index === safeHighlightedIndex;

                  return (
                    <div
                      key={option.value}
                      ref={(el) => {
                        optionRefs.current[index] = el;
                      }}
                      id={`${listboxId}-opt-${index}`}
                      role="option"
                      aria-selected={isSelected}
                      aria-disabled={option.disabled || undefined}
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => {
                        if (!option.disabled) setHighlightedIndex(index);
                      }}
                      onClick={() => handleSelectOption(option)}
                      className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm transition ${
                        option.disabled
                          ? "cursor-not-allowed text-slate-300"
                          : isSelected
                            ? "cursor-pointer bg-[#B9E4E8]/45 font-semibold text-[#071B2B]"
                            : isHighlighted
                              ? "cursor-pointer bg-[#B9E4E8]/30 text-[#071B2B]"
                              : "cursor-pointer text-[#071B2B] hover:bg-[#EEEEEE]/70"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate">{option.label}</div>
                        {option.description && (
                          <div
                            className={`mt-0.5 truncate text-xs font-normal ${
                              option.disabled ? "text-slate-300" : "text-slate-500"
                            }`}
                          >
                            {option.description}
                          </div>
                        )}
                      </div>

                      {isSelected && (
                        <Check
                          size={16}
                          aria-hidden="true"
                          className="shrink-0 text-[#167D8D]"
                        />
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

export default CustomSelect;
