import { Anchor, Box, Button, Container, Divider, Flex, Image, Progress, Stack, Text, Title } from '@mantine/core'
import { IconBook, IconChevronRight, IconDownload, IconFileText, IconPencil, IconRefresh } from '@tabler/icons-react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { Fragment, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { ScalableIcon } from '@/components/common/ScalableIcon'
import BrandGithub from '@/components/icons/BrandGithub'
import Page from '@/components/layout/Page'
import { useIsSmallScreen } from '@/hooks/useScreenChange'
import useVersion from '@/hooks/useVersion'
import platform from '@/platform'
import iconPNG from '@/static/icon.png'
import {
  downloadUpdate,
  installUpdate,
  openReleasePage,
  showUpdateInFolder,
  useUpdateStore,
} from '@/stores/updateStore'
import { BRAND, REPO_URL } from '@shared/brand'

const REBOX_REPO = REPO_URL
const UPSTREAM_REPO = 'https://github.com/chatboxai/chatbox'

export const Route = createFileRoute('/about')({
  component: RouteComponent,
})

function RouteComponent() {
  const { t, i18n: _i18n } = useTranslation()
  const navigate = useNavigate()
  const version = useVersion()
  const isSmallScreen = useIsSmallScreen()

  return (
    <Page title={t('About')}>
      <Container size="md" p={0}>
        <Stack gap="xxl" px={isSmallScreen ? 'sm' : 'md'} py={isSmallScreen ? 'xl' : 'md'}>
          <Flex gap="xxl" p="md" className="rounded-lg bg-chatbox-background-secondary">
            <Image h={100} w={100} mah={'20vw'} maw={'20vw'} src={iconPNG} />
            <Stack flex={1} gap="xxs">
              <Flex justify="space-between" align="center" wrap="wrap" gap={isSmallScreen ? 'xs' : 'sm'} rowGap="xs">
                <Title order={5} lh={1.5} lineClamp={1} title={`${BRAND.name} v${version.version}`}>
                  {BRAND.name} {/\d/.test(version.version) ? `(v${version.version})` : ''}
                </Title>

                {platform.type === 'desktop' ? (
                  <DesktopUpdateSection />
                ) : (
                  <Button
                    size="xs"
                    variant="default"
                    radius="xl"
                    className="flex-shrink-0"
                    onClick={() => platform.openLink(`${REBOX_REPO}/releases`)}
                  >
                    {t('Check Update')}
                  </Button>
                )}
              </Flex>
              <Text>{t('about-slogan')}</Text>
              <Text c="chatbox-tertiary">
                Rebox is a fork of Chatbox Community Edition v1.21.1, licensed under GPLv3.
              </Text>

              <Flex gap="sm">
                <Anchor
                  size="sm"
                  href={`${REBOX_REPO}/blob/main/LICENSE`}
                  target="_blank"
                  underline="hover"
                  c="chatbox-tertiary"
                >
                  GPLv3
                </Anchor>
                <Anchor size="sm" href={UPSTREAM_REPO} target="_blank" underline="hover" c="chatbox-tertiary">
                  Chatbox (upstream)
                </Anchor>
              </Flex>
            </Stack>
          </Flex>

          <List>
            <ListItem
              icon={<IconBook className="w-full h-full" />}
              title={t('Manual')}
              onClick={() => navigate({ to: '/manual' })}
            />
            <ListItem
              icon={<BrandGithub className="w-full h-full" />}
              title={t('Github')}
              link={REBOX_REPO}
              value="reproart/rebox"
            />
            <ListItem
              icon={<IconFileText className="w-full h-full" />}
              title={t('Changelog')}
              link={`${REBOX_REPO}/releases`}
            />
            <ListItem
              icon={<IconPencil className="w-full h-full" />}
              title={t('Feedback')}
              link={`${REBOX_REPO}/issues`}
            />
          </List>
        </Stack>
      </Container>
    </Page>
  )
}

function formatSize(bytes: number) {
  return `${Math.round(bytes / 1024 / 1024)} MB`
}

/**
 * Update section in the About page hero (desktop): check, download with progress, install.
 * Releases come from GitHub (see src/main/app-updater.ts).
 */
function DesktopUpdateSection() {
  const { t } = useTranslation()
  const status = useUpdateStore((s) => s.status)
  const progress = useUpdateStore((s) => s.progress)
  const updateVersion = useUpdateStore((s) => s.version)
  const assetName = useUpdateStore((s) => s.assetName)
  const assetSize = useUpdateStore((s) => s.assetSize)
  const unverified = useUpdateStore((s) => s.unverified)
  const installMode = useUpdateStore((s) => s.installMode)
  const error = useUpdateStore((s) => s.error)

  const handleCheck = async () => {
    useUpdateStore.setState({ status: 'checking', error: null })
    try {
      const result = await platform.checkForUpdate?.()
      // If check was skipped (another check already in progress), reset UI
      if (result && !result.started) {
        const { status: currentStatus } = useUpdateStore.getState()
        if (currentStatus === 'checking') {
          useUpdateStore.setState({ status: 'idle' })
        }
      }
    } catch {
      useUpdateStore.setState({ status: 'idle' })
    }
    // Safety timeout: if still stuck at 'checking' after 30s, reset
    setTimeout(() => {
      if (useUpdateStore.getState().status === 'checking') {
        useUpdateStore.setState({ status: 'idle' })
      }
    }, 30_000)
  }

  switch (status) {
    case 'checking':
      return (
        <Button size="xs" variant="default" radius="xl" className="flex-shrink-0" loading>
          {t('Checking...')}
        </Button>
      )

    case 'available':
      return (
        <Stack gap={4} align="flex-end" className="flex-shrink-0">
          <Button
            size="xs"
            variant="filled"
            color="chatbox-brand"
            radius="xl"
            leftSection={<ScalableIcon icon={IconDownload} size={14} />}
            onClick={downloadUpdate}
          >
            {assetName
              ? `${t('Download')} v${updateVersion}${assetSize ? ` (${formatSize(assetSize)})` : ''}`
              : `${t('Open releases page')} (v${updateVersion})`}
          </Button>
          {unverified && (
            <Text size="xs" c="chatbox-warning" ta="right" maw={280}>
              {t(
                'This release came without a checksum, so Rebox does not download and install it itself. Check it on its page.'
              )}
            </Text>
          )}
          <Anchor size="xs" c="chatbox-tertiary" onClick={openReleasePage}>
            {t("What's new")}
          </Anchor>
        </Stack>
      )

    case 'downloading':
      return (
        <Stack gap={4} flex={1} maw={200}>
          <Text size="xs" c="chatbox-brand" ta="right">
            {`${t('Downloading...')} ${progress}%`}
          </Text>
          <Progress value={progress} size="xs" color="chatbox-brand" animated />
        </Stack>
      )

    case 'downloaded': {
      const restarts = installMode === 'replace' || installMode === 'package-manager'
      return (
        <Stack gap={4} align="flex-end" className="flex-shrink-0">
          <Button
            size="xs"
            variant="filled"
            color="chatbox-brand"
            radius="xl"
            leftSection={<ScalableIcon icon={restarts ? IconRefresh : IconDownload} size={14} />}
            onClick={installMode === 'folder' ? showUpdateInFolder : installUpdate}
          >
            {restarts
              ? `${t('Restart & Update')} (v${updateVersion})`
              : installMode === 'open'
                ? `${t('Open installer')} (v${updateVersion})`
                : t('Show in folder')}
          </Button>
          {installMode !== 'folder' && (
            <Anchor size="xs" c="chatbox-tertiary" onClick={showUpdateInFolder}>
              {t('Show in folder')}
            </Anchor>
          )}
        </Stack>
      )
    }

    case 'error':
      return (
        <Stack gap={2} align="flex-end" className="flex-shrink-0" maw={280}>
          <Flex gap="xs" align="center">
            <Text size="xs" c="chatbox-error">
              {t('Update failed')}
            </Text>
            <Button size="xs" variant="default" radius="xl" onClick={handleCheck}>
              {t('Retry')}
            </Button>
          </Flex>
          {error && (
            <Text size="xs" c="chatbox-tertiary" ta="right" lineClamp={2}>
              {error}
            </Text>
          )}
          <Anchor size="xs" c="chatbox-tertiary" onClick={openReleasePage}>
            {t('Open releases page')}
          </Anchor>
        </Stack>
      )

    case 'up-to-date':
      return (
        <Text size="xs" c="chatbox-tertiary" className="flex-shrink-0">
          {t('Already up to date')}
        </Text>
      )

    default:
      return (
        <Button size="xs" variant="default" radius="xl" className="flex-shrink-0" onClick={handleCheck}>
          {t('Check Update')}
        </Button>
      )
  }
}

function List(props: { children: ReactElement[] }) {
  return (
    <Stack gap={0} className="rounded-lg bg-chatbox-background-secondary">
      {props.children.map((child, index) => (
        <Fragment key={`child-${index}`}>
          {child}
          {index !== props.children.length - 1 && <Divider />}
        </Fragment>
      ))}
    </Stack>
  )
}

function ListItem({
  icon,
  title,
  link,
  value,
  right,
  onClick,
}: {
  icon: ReactElement
  title: string
  link?: string
  value?: string
  right?: ReactElement
  onClick?: () => void
}) {
  return (
    <Flex
      px="md"
      py="sm"
      gap="xs"
      align="center"
      className={link || onClick ? 'cursor-pointer' : ''}
      onClick={() => (onClick ? onClick() : link && platform.openLink(link))}
      c="chatbox-tertiary"
    >
      <Box w={20} h={20} className="flex-shrink-0 " c="chatbox-primary">
        {icon}
      </Box>
      <Text flex={1} size="md">
        {title}
      </Text>

      {right ? (
        right
      ) : (
        <>
          {value && (
            <Text size="md" c="chatbox-tertiary">
              {value}
            </Text>
          )}
          {(link || onClick) && <ScalableIcon icon={IconChevronRight} size={20} className="!text-inherit" />}
        </>
      )}
    </Flex>
  )
}
