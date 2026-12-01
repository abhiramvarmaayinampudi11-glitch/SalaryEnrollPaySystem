
import { useState } from 'react'

function StatutoryRules() {
    const [activeTab, setActiveTab] = useState('EPF')

    const tabs = ['EPF', 'EPS', 'ESIC']

    return (
        <div className="employee-page">
            <div className="employee-heading">
                <div>
                    <h1>Statutory Rules</h1>
                    <p>View and manage employee statutory contribution rules.</p>
                </div>
            </div>

            <div className="employee-panel">
                <div className="employee-toolbar">
                    <h2>Contribution Rules</h2>
                    <span>Rules will be loaded from the backend</span>
                </div>

                <div className="quick-links">
                    {tabs.map((tab) => (
                        <button
                            key={tab}
                            type="button"
                            className={`statutory-tab ${activeTab === tab ? 'active' : ''}`}
                            onClick={() => setActiveTab(tab)}
                        >
                            {tab}
                        </button>
                    ))}
                </div>

                <div className="panel">
                    <h2>{activeTab} Rules</h2>
                    <p>
                        {activeTab === 'EPF' &&
                            'Employee Provident Fund contribution rules and wage limits.'}
                        {activeTab === 'EPS' &&
                            'Employee Pension Scheme eligibility and contribution rules.'}
                        {activeTab === 'ESIC' &&
                            'Employee State Insurance contribution rules and wage limits.'}
                    </p>

                    <div className="form-grid">
                        <div>
                            <label>Employee Contribution Rate</label>
                            <input value="Awaiting backend data" readOnly />
                        </div>

                        <div>
                            <label>Employer Contribution Rate</label>
                            <input value="Awaiting backend data" readOnly />
                        </div>

                        <div>
                            <label>Wage Limit</label>
                            <input value="Awaiting backend data" readOnly />
                        </div>

                        <div>
                            <label>Effective Date</label>
                            <input value="Awaiting backend data" readOnly />
                        </div>
                    </div>

                    <p className="form-note">
                        Contribution values are not hardcoded. They will be displayed
                        after connecting the statutory rules API.
                    </p>
                </div>
            </div>
        </div>
    )
}

export default StatutoryRules
