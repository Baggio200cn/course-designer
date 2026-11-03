import React from 'react';
import V2App from './v2/V2App';
import MicroPlannerPage from './v2/assistant/MicroPlannerPage';
import './v2/v2.css';

function App() {
  return new URLSearchParams(window.location.search).has('microPlanner') ? <MicroPlannerPage /> : <V2App />;
}

export default App;
