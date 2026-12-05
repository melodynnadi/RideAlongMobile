import React from 'react';
import { RiderDetailReference } from '@/components/reference/RiderReferenceScreens';
import { FeatureTourProvider, RIDER_RIDE_DETAIL_TIPS } from '@/components/tips/FeatureTour';

export default function RideDetailScreen() {
  return (
    <FeatureTourProvider tourKey="rider-ride-detail" steps={RIDER_RIDE_DETAIL_TIPS}>
      <RiderDetailReference />
    </FeatureTourProvider>
  );
}
