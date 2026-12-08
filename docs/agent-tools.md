# Agent Tools

## Read tools (Phase 3A)
list_tasks, list_subjects, list_upcoming_exams, get_study_statistics, get_schedule.

## Write tools (Phase 3B, approval-gated)
create_task, update_task, complete_task, delete_task, create_goal, create_calendar_event, delete_calendar_event, add_study_session.

All writes require explicit approval (AGENT_APPROVAL_*). delete_* require confirm:true. Identity fields cannot be supplied by the model.