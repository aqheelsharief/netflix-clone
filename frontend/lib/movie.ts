export type Movie = {
    id: string;
    /** Task 5: absent means "movie". A series card is drawn by the same components. */
    kind?: "movie" | "series";
    seasonCount?: number;
    title: string;
    description: string;
    longDescription: string;
    backdrop: string;
    poster: string;
    year: number;
    rating: string;
    duration: string;
    genres: string[];
    cast: string[];
    match: number;
    isNew?: boolean;
    isTop10?: boolean;
    /** Mock data only. The API never sends the file path: video comes from /stream (signed URL). */
    videoUrl?: string;
    /** Recommendation rows only (set by recToMovie): the server's "92% match" and a short why. */
    matchPct?: number;
    reason?: string;
};
