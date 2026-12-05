import React from 'react';
import { RiderAvailableReference } from '@/components/reference/RiderReferenceScreens';
import { FeatureTourProvider, RIDER_BROWSE_TIPS } from '@/components/tips/FeatureTour';

export default function AvailableRidesScreen() {
  return (
    <FeatureTourProvider tourKey="rider-browse" steps={RIDER_BROWSE_TIPS}>
      <RiderAvailableReference />
    </FeatureTourProvider>
  );
}
