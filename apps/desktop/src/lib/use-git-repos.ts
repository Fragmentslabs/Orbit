"use client";

import { useEffect, useState } from "react";
import { useWorkspaceInvoke } from "@/src/lib/workspace-backend";
import type { GitRepoEntry, GitReposResult } from "@/src/lib/folders";

/**
 * The git repositories that live in the chat's working folders — the main one and
 * the attached ones. In each one: the folder itself when it is a repo, plus the subfolders
 * with their own git (`front/`, `back/`, each with its own). With none, it returns an
 * empty list — and then whoever consumes it goes back to talking to the main folder, as
 * it always was.
 *
 * The scan is main's (it touches the disk), so it runs once per folder
 * change — and not on every render. Whoever needs the list in two places (the file
 * panel and the changes view) calls the hook in both: the answer is the
 * same and the cost is one directory scan.
 */
export function useGitRepos(folders: string[]): GitRepoEntry[] {
  const wsInvoke = useWorkspaceInvoke();
  const [repos, setRepos] = useState<GitRepoEntry[]>([]);

  // Keyed by content, so a caller that rebuilds the array each render does not rescan or loop.
  const foldersKey = folders.join("\n");

  useEffect(() => {
    if (!foldersKey) {
      setRepos((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    let cancelled = false;
    void wsInvoke("git:repos", foldersKey.split("\n"))
      .then((result) => {
        if (cancelled) return;
        const r = result as GitReposResult;
        setRepos(r.ok ? r.repos : []);
      });
    return () => {
      cancelled = true;
    };
  }, [foldersKey, wsInvoke]);

  return repos;
}
