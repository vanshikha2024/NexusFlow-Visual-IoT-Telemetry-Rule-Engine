import { Subject } from 'rxjs';

const changes$ = new Subject();

// Publish only after history creation or a status update has succeeded.
export const publishExecutionHistoryChange = () => changes$.next();

export const getExecutionHistoryChanges = () => changes$.asObservable();
