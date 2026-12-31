import { redirect } from "next/navigation";

// The old upload screen lives in the admin dashboard now.
export default function OldUploadPage() {
  redirect("/admin/movies/new");
}
