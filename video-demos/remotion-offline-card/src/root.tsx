import { Composition } from 'remotion';
import { OfflineCard } from './OfflineCard';

export function RemotionRoot() {
  return (
    <Composition
      id="OfflineCard"
      component={OfflineCard}
      durationInFrames={180}
      fps={30}
      width={1920}
      height={1080}
    />
  );
}
