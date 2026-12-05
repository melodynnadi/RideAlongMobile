import React from 'react';
import { RiderRequestReference } from '@/components/reference/RiderReferenceScreens';
import { FeatureTourProvider, RIDER_REQUEST_TIPS } from '@/components/tips/FeatureTour';

export default function BookScreen() {
  return (
    <FeatureTourProvider tourKey="rider-request" steps={RIDER_REQUEST_TIPS}>
      <RiderRequestReference />
    </FeatureTourProvider>
  );
}
