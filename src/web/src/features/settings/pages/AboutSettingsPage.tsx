import { ExternalLink } from 'lucide-react'
import { SettingsActionPage, SettingsTask } from '../ui/SettingsActionPage'
import { SettingsRow } from '../ui/SettingsRow'

export function AboutSettingsPage() {
  return <SettingsActionPage title="关于" description="本人 fork 自用。">
    <SettingsTask title="应用">
      <div className="settings-list-card">
        <SettingsRow title="OmarTangentry" description="个人自用的 Tangentry fork。" />
      </div>
    </SettingsTask>
    <SettingsTask title="项目仓库">
      <div className="settings-list-card">
        <SettingsRow title="原版仓库" description="mu-zi-lee/Tangentry">
          <a className="button button-secondary" href="https://github.com/mu-zi-lee/Tangentry" target="_blank" rel="noopener noreferrer"><ExternalLink size={14} aria-hidden="true"/>打开原版</a>
        </SettingsRow>
        <SettingsRow title="fork 仓库" description="YukiHimeno/Tangentry">
          <a className="button button-secondary" href="https://github.com/YukiHimeno/Tangentry" target="_blank" rel="noopener noreferrer"><ExternalLink size={14} aria-hidden="true"/>打开 fork</a>
        </SettingsRow>
      </div>
    </SettingsTask>
  </SettingsActionPage>
}
