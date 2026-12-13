"use client";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export interface Choice {
  value: string;
  label: string;
}

/** A shadcn Select whose value lives in React state (for live calculators, not GET forms). */
export function ChoiceSelect({
  id,
  value,
  onChange,
  choices,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  choices: Choice[];
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} className="w-full min-w-0">
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="max-h-80">
        {choices.map((choice) => (
          <SelectItem key={choice.value} value={choice.value}>
            {choice.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
