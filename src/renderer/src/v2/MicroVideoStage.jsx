import React from 'react';
import MicroPlannerPage from './assistant/MicroPlannerPage';

// One course-bound workspace; historical artifacts remain in storage.
export default function MicroVideoStage({ notebookId, lessonNumber, courseName, api, onSaved, onSelectLesson }) {
  return <MicroPlannerPage context={{ notebookId, lessonNumber, courseName }} api={api} onSaved={onSaved} onSelectLesson={onSelectLesson}/>;
}
