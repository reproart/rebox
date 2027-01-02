import { Stack, Tabs, Text, TextInput, Title } from '@mantine/core'
import { type Language, Theme } from '@shared/types'
import { createFileRoute } from '@tanstack/react-router'
import type { FC } from 'react'
import { useTranslation } from 'react-i18next'
import { AdaptiveSelect } from '@/components/AdaptiveSelect'
import LazySlider from '@/components/common/LazySlider'
import { BackgroundSwitches } from '@/components/settings/BackgroundSwitches'
import { DataSettings } from '@/components/settings/DataSettings'
import { ChoiceRow, OtherRow, Part, SwitchRow } from '@/components/settings/rows'
import { languageNameMap, languages } from '@/i18n/locales'
import platform from '@/platform'
import { useSettingsStore } from '@/stores/settingsStore'

export const Route = createFileRoute('/settings/general')({
  component: RouteComponent,
})

/** Settings of the app itself, in three parts as those of the chats: how it looks, how it works, and the data */
export function RouteComponent() {
  const { t } = useTranslation()
  return (
    <Stack gap="md" p="md" maw={820}>
      <Title order={5}>{t('General Settings')}</Title>
      {/* all stay mounted: a backup or a restore goes on, and tells how it ended, when another tab is looked at */}
      <Tabs defaultValue="view">
        <Tabs.List mb="md">
          <Tabs.Tab value="view">{t('Appearance')}</Tabs.Tab>
          <Tabs.Tab value="work">{t('Work and network')}</Tabs.Tab>
          <Tabs.Tab value="data">{t('Data')}</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="view">
          <View />
        </Tabs.Panel>
        <Tabs.Panel value="work">
          <Work />
        </Tabs.Panel>
        <Tabs.Panel value="data">
          <DataSettings />
        </Tabs.Panel>
      </Tabs>
    </Stack>
  )
}

const View: FC = () => {
  const { t } = useTranslation()
  const { setSettings, ...settings } = useSettingsStore((state) => state)
  return (
    <Stack gap="lg">
      <Part name={t('The app')}>
        <OtherRow name={t('Language')}>
          <AdaptiveSelect
            w={240}
            aria-label={t('Language') ?? undefined}
            comboboxProps={{ withinPortal: true }}
            value={settings.language}
            data={languages.map((language) => ({ value: language, label: languageNameMap[language] }))}
            onChange={(language) => language && setSettings({ language: language as Language })}
          />
        </OtherRow>
        <ChoiceRow
          name={t('Theme')}
          value={`${settings.theme}`}
          options={[
            { value: `${Theme.System}`, label: t('As in the system') },
            { value: `${Theme.Light}`, label: t('Light') },
            { value: `${Theme.Dark}`, label: t('Dark') },
          ]}
          onChange={(theme) => setSettings({ theme: Number(theme) })}
        />
        <ChoiceRow
          name={t('Startup Page')}
          value={settings.startupPage ?? 'home'}
          options={[
            { value: 'home', label: t('Start screen') },
            { value: 'session', label: t('Last chat') },
          ]}
          onChange={(startupPage) => setSettings({ startupPage })}
        />
      </Part>
      <Part name={t('Text')}>
        <OtherRow name={t('Font Size')}>
          <div className="flex items-center gap-4 flex-[1_1_240px] max-w-[340px]">
            {/* applied when let go: the page moves under the pointer otherwise */}
            <LazySlider
              className="flex-1"
              min={10}
              max={22}
              step={1}
              marks={[{ value: 14 }]}
              value={settings.fontSize}
              onChange={(fontSize) => setSettings({ fontSize })}
              thumbLabel={t('Font Size') ?? undefined}
            />
            <Text size="xs" c="chatbox-tertiary" ta="right" miw={48}>
              {settings.fontSize}
            </Text>
          </div>
        </OtherRow>
        <ChoiceRow
          name={t('Reply Font')}
          more={t('Serif is easier to read in long replies.')}
          value={settings.messageFont ?? 'sans'}
          options={[
            { value: 'sans', label: t('Sans-serif'), font: 'var(--rebox-font-sans)' },
            { value: 'serif', label: t('Serif'), font: 'var(--rebox-font-serif)' },
          ]}
          onChange={(messageFont) => setSettings({ messageFont })}
        />
      </Part>
    </Stack>
  )
}

const Work: FC = () => {
  const { t } = useTranslation()
  const { setSettings, ...settings } = useSettingsStore((state) => state)
  const desktop = platform.type === 'desktop'
  return (
    <Stack gap="lg">
      {desktop && (
        <>
          <Part name={t('Without the window')}>
            <BackgroundSwitches />
          </Part>
          <Part name={t('New versions')}>
            <SwitchRow
              name={t('Automatic updates')}
              on={!!settings.autoUpdate}
              onChange={(autoUpdate) => setSettings({ autoUpdate })}
            />
            <SwitchRow
              name={t('Beta updates')}
              on={!!settings.betaUpdate}
              onChange={(betaUpdate) => setSettings({ betaUpdate })}
            />
          </Part>
        </>
      )}
      <Part name={t('Network')}>
        {desktop && (
          <SwitchRow
            name={t('Background network requests')}
            more={t(
              'Rebox itself only checks GitHub for updates once a day and refreshes the model catalog from models.dev. When off, neither happens on its own: check for updates in About, refresh models with Fetch in the provider settings. Requests to the models you use are not affected.'
            )}
            on={settings.backgroundNetwork !== false}
            onChange={(backgroundNetwork) => setSettings({ backgroundNetwork })}
          />
        )}
        <OtherRow name={t('Network Proxy')}>
          <TextInput
            w={280}
            aria-label={t('Network Proxy') ?? undefined}
            placeholder="socks5://127.0.0.1:6153"
            value={settings.proxy}
            onChange={(e) => setSettings({ proxy: e.currentTarget.value })}
          />
        </OtherRow>
      </Part>
    </Stack>
  )
}
