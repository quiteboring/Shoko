import { createThemesiaSource } from "./themesia.ts";

export const thunderscans = createThemesiaSource({
  id: "thunderscans",
  name: "Thunder Scans",
  base: "https://en-thunderscans.com",
  seriesPath: "/comics/",
  host: "en-thunderscans.com",
});
