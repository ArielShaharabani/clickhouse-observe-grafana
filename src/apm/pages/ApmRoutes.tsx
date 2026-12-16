/**
 * APM routes under `/a/<plugin-id>/apm/`. Every page renders inside ApmShell (shared chrome and
 * search context). Unknown paths go to the service inventory, keeping the query string.
 */
import React from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { prefixRoute } from '../../utils/utils.routing';
import { ApmShell } from '../components/ApmShell';
import { APM_ROUTE } from '../constants';
import { PendingPage } from './PendingPage';
import { ServicePage } from './ServicePage';
import { ServicesPage } from './ServicesPage';

export function ApmRoutes() {
  const location = useLocation();
  return (
    <ApmShell>
      <Routes>
        <Route path="services" element={<ServicesPage />} />
        <Route path="services/:service/*" element={<ServicePage />} />
        <Route path="traces" element={<PendingPage feature="Traces" />} />
        <Route path="dependencies" element={<PendingPage feature="Dependencies" />} />
        <Route path="service-map" element={<PendingPage feature="Service map" />} />
        <Route
          path="*"
          element={<Navigate to={{ pathname: prefixRoute(`${APM_ROUTE}/services`), search: location.search }} replace />}
        />
      </Routes>
    </ApmShell>
  );
}
