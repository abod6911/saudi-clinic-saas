import {
  BellRing,
  CalendarCheck,
  FileHeart,
  MonitorPlay,
  Receipt,
  Star,
} from "lucide-react";
import type { ModuleIconName } from "@/lib/modules/registry";

interface ModuleIconProps {
  name: ModuleIconName;
  className?: string;
}

export function ModuleIcon({ name, className = "h-5 w-5" }: ModuleIconProps) {
  switch (name) {
    case "CalendarCheck":
      return <CalendarCheck className={className} />;
    case "MonitorPlay":
      return <MonitorPlay className={className} />;
    case "FileHeart":
      return <FileHeart className={className} />;
    case "Receipt":
      return <Receipt className={className} />;
    case "BellRing":
      return <BellRing className={className} />;
    case "Star":
      return <Star className={className} />;
  }
}
