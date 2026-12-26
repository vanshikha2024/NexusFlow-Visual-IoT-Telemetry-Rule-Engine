import { Subject } from 'rxjs';

const workflowActivity$ = new Subject();

export const publishWorkflowActivity = (activity) => {
  workflowActivity$.next(activity);
};

export const getWorkflowActivityStream = () => {
  return workflowActivity$.asObservable();
};