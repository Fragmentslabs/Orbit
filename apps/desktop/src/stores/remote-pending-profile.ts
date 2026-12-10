import { create } from "zustand"

/** The agent the next new chat of the other desktop is born with (cleared once it is used). */
export const useRemotePendingProfile = create<{ profile: string | null; set: (profile: string | null) => void }>((set) => ({
  profile: null,
  set: (profile) => set({ profile }),
}))
