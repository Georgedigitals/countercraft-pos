import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';

const colors = {
  forest: '#10271D',
  deep: '#081810',
  cream: '#F8F5EC',
  ink: '#15271D',
  muted: '#647067',
  orange: '#F3A33B',
  green: '#2B6C4A',
  line: '#DCE2D7',
};

const font = 'Arial, Helvetica, sans-serif';

function rise(frame: number, start: number, fps: number, delay = 0) {
  return spring({
    frame: frame - start,
    fps,
    config: { damping: 18, mass: 0.8, stiffness: 110 },
    delay,
  });
}

function Feature({
  label,
  value,
  index,
  progress,
}: {
  label: string;
  value: string;
  index: number;
  progress: number;
}) {
  const y = interpolate(progress, [0, 1], [34, 0]);
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 20,
        borderTop: `1px solid ${colors.line}`,
        padding: '21px 0',
        opacity: progress,
        transform: `translateY(${y}px)`,
      }}
    >
      <div
        style={{
          width: 42,
          height: 42,
          display: 'grid',
          placeItems: 'center',
          borderRadius: 14,
          color: colors.green,
          background: '#E4EEE5',
          fontSize: 15,
          fontWeight: 800,
        }}
      >
        {index.toString().padStart(2, '0')}
      </div>
      <div style={{ flex: 1 }}>
        <div style={{ color: colors.ink, fontSize: 22, fontWeight: 750 }}>{label}</div>
        <div style={{ color: colors.muted, fontSize: 16, marginTop: 4 }}>{value}</div>
      </div>
      <div
        style={{
          width: 12,
          height: 12,
          borderRadius: 99,
          background: colors.green,
          boxShadow: '0 0 0 7px rgba(43,108,74,.10)',
        }}
      />
    </div>
  );
}

export const OfflineCard = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const cardProgress = rise(frame, 0, fps);
  const titleProgress = rise(frame, 9, fps);
  const statusProgress = rise(frame, 22, fps, 3);
  const featureOne = rise(frame, 37, fps);
  const featureTwo = rise(frame, 48, fps);
  const featureThree = rise(frame, 59, fps);
  const finalProgress = rise(frame, 105, fps);
  const signalPulse = 1 + Math.sin((frame / fps) * Math.PI * 2 * 1.1) * 0.05;
  const titleY = interpolate(titleProgress, [0, 1], [52, 0]);
  const cardScale = interpolate(cardProgress, [0, 1], [0.97, 1]);
  const exitOpacity = interpolate(frame, [166, 179], [1, 0.25], { extrapolateLeft: 'clamp' });

  return (
    <AbsoluteFill
      style={{
        backgroundColor: colors.deep,
        color: colors.cream,
        fontFamily: font,
        overflow: 'hidden',
        opacity: exitOpacity,
      }}
    >
      <AbsoluteFill
        style={{
          opacity: 0.32,
          backgroundImage:
            'radial-gradient(rgba(242,245,235,.22) 1px, transparent 1px), radial-gradient(ellipse at 12% 16%, rgba(58,111,76,.52), transparent 32%), radial-gradient(ellipse at 89% 84%, rgba(205,123,47,.23), transparent 28%)',
          backgroundSize: '26px 26px, auto, auto',
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: 116,
          right: 116,
          top: 94,
          bottom: 94,
          borderRadius: 38,
          backgroundColor: colors.cream,
          color: colors.ink,
          padding: '58px 70px',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '0 40px 120px rgba(0,0,0,.34)',
          opacity: cardProgress,
          transform: `scale(${cardScale}) translateY(${interpolate(cardProgress, [0, 1], [32, 0])}px)`,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <div
              style={{
                width: 52,
                height: 52,
                borderRadius: 17,
                display: 'grid',
                placeItems: 'center',
                color: colors.cream,
                backgroundColor: colors.green,
                fontSize: 24,
                fontWeight: 900,
                letterSpacing: -2,
              }}
            >
              C
            </div>
            <div>
              <div style={{ fontSize: 21, fontWeight: 800, letterSpacing: -0.7 }}>CounterCraft</div>
              <div style={{ color: colors.muted, fontSize: 13, marginTop: 3 }}>RETAIL POS · OFFLINE READY</div>
            </div>
          </div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 11,
              padding: '13px 19px',
              borderRadius: 99,
              background: '#E8F0E7',
              color: colors.green,
              fontSize: 14,
              fontWeight: 850,
              letterSpacing: 1.15,
              opacity: statusProgress,
              transform: `translateY(${interpolate(statusProgress, [0, 1], [10, 0])}px)`,
            }}
          >
            <span
              style={{
                display: 'block',
                width: 10,
                height: 10,
                borderRadius: '50%',
                backgroundColor: colors.green,
                transform: `scale(${signalPulse})`,
                boxShadow: '0 0 0 7px rgba(43,108,74,.12)',
              }}
            />
            WORKING OFFLINE
          </div>
        </div>

        <div style={{ display: 'flex', flex: 1, alignItems: 'center', gap: 80, paddingTop: 15 }}>
          <div style={{ flex: 1.08, overflow: 'hidden' }}>
            <div
              style={{
                color: '#A3672E',
                fontSize: 15,
                fontWeight: 850,
                letterSpacing: 2.2,
                opacity: titleProgress,
              }}
            >
              YOUR STORE. STILL OPEN.
            </div>
            <div
              style={{
                marginTop: 18,
                fontSize: 78,
                lineHeight: 0.98,
                fontWeight: 900,
                letterSpacing: -5.5,
                opacity: titleProgress,
                transform: `translateY(${titleY}px)`,
              }}
            >
              KEEP SELLING
              <br />
              <span style={{ color: colors.green }}>THROUGH</span>
              <br />
              <span style={{ color: colors.orange }}>THE OUTAGE.</span>
            </div>
            <div
              style={{
                marginTop: 22,
                color: colors.muted,
                fontSize: 20,
                lineHeight: 1.5,
                maxWidth: 590,
                opacity: titleProgress,
              }}
            >
              Checkout and save sales on this device. When the connection returns, your queue is
              ready to sync.
            </div>
          </div>

          <div style={{ flex: 0.92, maxWidth: 560 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-end',
                justifyContent: 'space-between',
                marginBottom: 9,
                opacity: featureOne,
              }}
            >
              <div>
                <div style={{ color: colors.muted, fontSize: 13, fontWeight: 750, letterSpacing: 1.5 }}>
                  LOCAL QUEUE
                </div>
                <div style={{ color: colors.ink, fontSize: 54, fontWeight: 900, letterSpacing: -3 }}>
                  03 <span style={{ color: colors.green, fontSize: 25 }}>SAVED</span>
                </div>
              </div>
              <div
                style={{
                  width: 84,
                  height: 84,
                  marginBottom: 4,
                  borderRadius: 25,
                  display: 'grid',
                  placeItems: 'center',
                  backgroundColor: colors.green,
                  color: colors.cream,
                  transform: `scale(${interpolate(featureOne, [0, 1], [0.5, 1])})`,
                  fontSize: 35,
                  fontWeight: 900,
                }}
              >
                ✓
              </div>
            </div>
            <Feature label="Owner + cashier access" value="Saved owner login or cashier PIN" index={1} progress={featureOne} />
            <Feature label="Sales saved locally" value="Your queue stays on this device" index={2} progress={featureTwo} />
            <Feature label="Sync when online" value="Continue from the saved queue" index={3} progress={featureThree} />
          </div>
        </div>

        <div
          style={{
            borderTop: `1px solid ${colors.line}`,
            paddingTop: 17,
            display: 'flex',
            justifyContent: 'space-between',
            color: colors.muted,
            fontSize: 13,
            fontWeight: 750,
            letterSpacing: 1,
            opacity: finalProgress,
          }}
        >
          <span>COUNTERCRAFT · LOCAL FIRST</span>
          <span>SELL NOW. SYNC LATER.</span>
        </div>
      </div>
    </AbsoluteFill>
  );
};
