import { useEffect, useRef, useState } from "react";
import { DayPicker } from "react-day-picker";
import { format, isValid } from "date-fns";
import { id as idLocale } from "react-day-picker/locale/id";
import { CalendarDays, ChevronDown, X } from "lucide-react";

import "react-day-picker/style.css";

interface DatePickerProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  min?: string;
  max?: string;
  disabled?: boolean;
  required?: boolean;
  clearable?: boolean;
  id?: string;
  name?: string;
  className?: string;
}

function parseDate(value?: string): Date | undefined {
  if (!value) return undefined;

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return undefined;

  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);

  const date = new Date(year, month, day);

  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month ||
    date.getDate() !== day
  ) {
    return undefined;
  }

  return date;
}

export default function DatePicker({
  value,
  onChange,
  placeholder = "Pilih tanggal",
  min,
  max,
  disabled = false,
  required = false,
  clearable = true,
  id,
  name,
  className = "",
}: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const selectedDate = parseDate(value);
  const minDate = parseDate(min);
  const maxDate = parseDate(max);

  useEffect(() => {
    if (!open) return;

    const handleOutsideClick = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [open]);

  const handleSelect = (date: Date | undefined) => {
    if (!date) return;

    onChange(format(date, "yyyy-MM-dd"));
    setOpen(false);
  };

  return (
    <div ref={containerRef} className={`relative w-full ${className}`}>
      <input type="hidden" name={name} value={value} required={required} />

      <button
        id={id}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((previous) => !previous)}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={`
          flex h-10 w-full items-center justify-between gap-2
          rounded-xl border border-slate-200 bg-white px-3
          text-left text-sm text-edw-navy
          transition-all duration-200
          hover:border-edw-teal
          focus:outline-none focus:ring-4 focus:ring-edw-teal/10
          disabled:cursor-not-allowed disabled:bg-slate-100
          disabled:text-slate-400
          ${open ? "border-edw-teal ring-4 ring-edw-teal/10" : ""}
        `}
      >
        <span className="flex min-w-0 items-center gap-2">
          <CalendarDays size={16} className="shrink-0 text-edw-teal" />

          <span
            className={selectedDate ? "truncate" : "truncate text-slate-400"}
          >
            {selectedDate && isValid(selectedDate)
              ? format(selectedDate, "dd/MM/yyyy")
              : placeholder}
          </span>
        </span>

        <span className="flex shrink-0 items-center gap-2">
          {clearable && value && !disabled && (
            <span
              role="button"
              tabIndex={0}
              aria-label="Hapus tanggal"
              onClick={(event) => {
                event.stopPropagation();
                onChange("");
                setOpen(false);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  event.stopPropagation();
                  onChange("");
                  setOpen(false);
                }
              }}
              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-rose-500"
            >
              <X size={14} />
            </span>
          )}

          <ChevronDown
            size={16}
            className={`text-slate-400 transition-transform ${
              open ? "rotate-180" : ""
            }`}
          />
        </span>
      </button>

      {open && !disabled && (
        <div
          role="dialog"
          aria-label="Pilih tanggal"
          className="
            absolute left-0 top-full z-[100]
            mt-2 rounded-2xl border border-slate-200
            bg-white p-3
            shadow-[0_12px_32px_rgba(7,27,43,0.15)]
          "
        >
          <DayPicker
            mode="single"
            selected={selectedDate}
            onSelect={handleSelect}
            locale={idLocale}
            weekStartsOn={1}
            showOutsideDays
            disabled={(date) =>
              (!!minDate && date < minDate) || (!!maxDate && date > maxDate)
            }
            startMonth={minDate}
            endMonth={maxDate}
            classNames={{
              root: "text-edw-navy",
              months: "flex flex-col",
              month: "space-y-3",
              month_caption:
                "relative flex h-9 items-center justify-center px-10",
              caption_label: "text-sm font-bold text-edw-navy capitalize",
              nav: "absolute inset-x-0 top-0 flex items-center justify-between",
              button_previous:
                "flex h-8 w-8 items-center justify-center rounded-lg text-edw-teal hover:bg-edw-cyan/30",
              button_next:
                "flex h-8 w-8 items-center justify-center rounded-lg text-edw-teal hover:bg-edw-cyan/30",
              month_grid: "w-full border-collapse",
              weekdays: "flex",
              weekday:
                "w-9 text-center text-[11px] font-semibold text-slate-400",
              week: "mt-1 flex w-full",
              day: "flex h-9 w-9 items-center justify-center",
              day_button:
                "flex h-8 w-8 items-center justify-center rounded-lg text-xs font-medium transition-colors hover:bg-edw-cyan/30",
              selected:
                "rounded-lg bg-edw-teal text-white [&>button]:text-white [&>button]:hover:bg-edw-teal",
              today:
                "font-bold text-edw-teal [&>button]:border [&>button]:border-edw-teal",
              outside: "text-slate-300",
              disabled:
                "cursor-not-allowed text-slate-300 [&>button]:cursor-not-allowed [&>button]:opacity-40",
              hidden: "invisible",
            }}
          />

          <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={() => {
                onChange("");
                setOpen(false);
              }}
              className="text-xs font-medium text-slate-500 hover:text-rose-600"
            >
              Hapus
            </button>

            <button
              type="button"
              onClick={() => {
                const today = new Date();

                if (
                  (minDate && today < minDate) ||
                  (maxDate && today > maxDate)
                ) {
                  return;
                }

                onChange(format(today, "yyyy-MM-dd"));
                setOpen(false);
              }}
              className="rounded-lg bg-edw-teal px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-edw-navy"
            >
              Hari ini
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
