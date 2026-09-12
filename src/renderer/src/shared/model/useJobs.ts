import { useEffect, useState } from 'react';
import type { JobSnapshot } from '../../../../shared/types';

export function useJobs(): JobSnapshot[] {
  const [jobs, setJobs] = useState<JobSnapshot[]>([]);

  useEffect(() => {
    let receivedUpdate = false;
    const merge = (job: JobSnapshot): void => {
      receivedUpdate = true;
      setJobs((current) =>
        [job, ...current.filter((item) => item.id !== job.id)].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      );
    };
    const unsubscribe = window.voicy.onJobUpdate(merge);
    window.voicy.listJobs().then((snapshot) => {
      if (!receivedUpdate) setJobs(snapshot);
      else
        setJobs((current) => {
          const merged = new Map(snapshot.map((job) => [job.id, job]));
          for (const job of current) merged.set(job.id, job);
          return [...merged.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        });
    });
    return unsubscribe;
  }, []);

  return jobs;
}
