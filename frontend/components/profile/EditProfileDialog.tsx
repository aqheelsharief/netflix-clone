"use client";
import { useState } from "react";
import PreferenceFields from "@/components/profile/PreferenceFields";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import axiosInstance from "@/lib/axios";
import { getApiError } from "@/lib/api/apiError";

type Profile = { _id: string; name: string; isKids?: boolean; language?: string; maturityLevel?: string };

export default function EditProfileDialog({ profile, onClose, onSaved }: { profile: Profile; onClose: () => void; onSaved: (saved: Profile) => void }) {
  const [name, setName] = useState(profile.name);
  const [prefs, setPrefs] = useState({ isKids: !!profile.isKids, language: profile.language || "English", maturityLevel: profile.maturityLevel || "All" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const res = await axiosInstance.patch(`/profiles/${profile._id}`, { name: name.trim(), ...prefs });
      onSaved(res.data.profile);
    } catch (err) {
      setError(getApiError(err, "Could not save the profile.").message);
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open: boolean) => !open && !saving && onClose()}>
      <DialogContent showCloseButton={false} className="max-h-dvh overflow-y-auto bg-[#181818] text-white sm:max-w-sm">
        <DialogHeader><DialogTitle className="text-lg">Edit profile</DialogTitle></DialogHeader>
        <form onSubmit={save} className="space-y-3">
          <label className="block text-sm text-white/70">
            Name
            <input required maxLength={30} value={name} onChange={(e) => setName(e.target.value)} className="mt-1 w-full rounded border border-white/30 bg-transparent px-3 py-2 text-sm text-white focus:border-white focus:outline-none" />
          </label>
          <PreferenceFields value={prefs} onChange={setPrefs} />
          {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} disabled={saving} className="rounded border border-white/40 px-5 py-2 text-sm text-white/80 hover:border-white">Cancel</button>
            <button type="submit" disabled={saving || !name.trim()} className="rounded bg-white px-5 py-2 text-sm font-medium text-black disabled:opacity-40">{saving ? "Saving..." : "Save"}</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
