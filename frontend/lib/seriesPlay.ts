import { episodeHref } from "@/lib/titles";
import { episodeLabel } from "@/lib/time";
import type { PlayTarget, ResumeInfo } from "@/lib/seriesTypes";

export type PlayButtonModel = { label: string; href: string } | null;

/*
| The main button of a series page. The server picks the episode (resume / playTarget); the client only words it.
|   resume, same episode      -> "Resume S1:E3"
|   resume, isNext (finished) -> "Continue S1:E4"
|   no history                -> "Play S1:E1"
|   nothing playable          -> null (the page shows a disabled "Coming soon")
*/
export function playButtonModel(resume: ResumeInfo | null | undefined, playTarget: PlayTarget | null | undefined): PlayButtonModel {
  if (resume) {
    const tag = episodeLabel(resume.seasonNumber, resume.episodeNumber);
    return { label: `${resume.isNext ? "Continue" : "Resume"} ${tag}`, href: episodeHref(resume.episodeId) };
  }
  if (playTarget) {
    return { label: `Play ${episodeLabel(playTarget.seasonNumber, playTarget.episodeNumber)}`, href: episodeHref(playTarget.episodeId) };
  }
  return null;
}
