import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  translateCaughtError,
  isPlatformError,
} from '../../../lib/translateError.ts';
import { snapshotDay } from '../../../lib/formatDate.ts';
import { Button } from '../../Button.tsx';
import { adminBilling } from '../../../lib/api/endpoints.ts';
import { useToastStore } from '../../../stores/useToastStore.ts';

interface Props {
  onInserted: () => void;
}

export function TriggerSnapshotButton({ onInserted }: Props) {
  const { t } = useTranslation();
  const addToast = useToastStore((s) => s.addToast);
  const [busy, setBusy] = useState(false);

  const handleClick = async () => {
    setBusy(true);
    try {
      const res = await adminBilling.triggerRevenueSnapshot();
      if (res.outcome === 'inserted') {
        addToast(t('admin.billing.snapshot.insertedToast'), 'success');
        onInserted();
      } else {
        addToast(
          t('admin.billing.snapshot.alreadyExistsToast', {
            period: snapshotDay(res.period_start),
          }),
          'info',
        );
      }
    } catch (err: unknown) {
      addToast(
        translateCaughtError(err, t('admin.billing.snapshot.errorPrefix')),
        'danger',
        { platformLink: isPlatformError(err) },
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button
      variant="secondary"
      onClick={handleClick}
      disabled={busy}
      data-testid="admin-billing-trigger-snapshot-button"
    >
      {t('admin.billing.snapshot.triggerButton')}
    </Button>
  );
}
