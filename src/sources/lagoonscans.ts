import { createThemesiaSource } from "./themesia.ts";

export const lagoonscans = createThemesiaSource({
  id: "lagoonscans",
  name: "Lagoon Scans",
  base: "https://lagoonscans.com",
  seriesPath: "/manga/",
  host: "lagoonscans.com",
});
