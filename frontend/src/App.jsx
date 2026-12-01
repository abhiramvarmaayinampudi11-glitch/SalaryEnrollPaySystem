import { useState } from 'react'
import './App.css'


const employees = [
  { id: 'EMP001', name: 'Rahul Kumar', department: 'IT', basic: 25000, gross: 35000, deductions: 3500, net: 31500, status: 'Paid', ncpDays: 0 },
  { id: 'EMP002', name: 'Priya Sharma', department: 'HR', basic: 30000, gross: 42000, deductions: 4200, net: 37800, status: 'Paid', ncpDays: 2 },
  { id: 'EMP003', name: 'Arjun Reddy', department: 'Finance', basic: 22000, gross: 32000, deductions: 3200, net: 28800, status: 'Pending', ncpDays: 3 },
  { id: 'EMP004', name: 'Sneha Rao', department: 'IT', basic: 28000, gross: 40000, deductions: 4000, net: 36000, status: 'Paid', ncpDays: 0 },
]


function App() {
  const [activePage, setActivePage] = useState('Payroll Reports')
  const [isMonthFinalized, setIsMonthFinalized] = useState(false)
  const navigation = [
    { name: 'Payroll Reports', icon: '▤' },
    { name: 'PF & ESIC Export', icon: '⇩' },
    { name: 'Analytics', icon: '▥' },
  ]

  return (
    <div className="app-container">

      {/* SIDEBAR */}
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon">S</div>
          <div>
            <h2>SalaryEnroll</h2>
            <span>Payroll Management</span>
          </div>
        </div>

        <p className="menu-label">MAIN MENU</p>

        <nav>
          {navigation.map((item) => (
            <button
              key={item.name}
              className={`nav-item ${activePage === item.name ? 'active' : ''}`}
              onClick={() => setActivePage(item.name)}
            >
              <span>{item.icon}</span>
              {item.name}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="profile">
            <div className="avatar">A</div>
            <div>
              <strong>Admin User</strong>
              <small>Administrator</small>
            </div>
          </div>
        </div>
      </aside>

      {/* MAIN CONTENT */}
      <main className="main-content">

        <header className="topbar">
          <div>
            <h3>SalaryEnroll</h3>
            <span>Payroll Management System</span>
          </div>

          <div className="topbar-right">
            <span className="notification">♧</span>
            <div className="avatar">A</div>
          </div>
        </header>

        <div className="page-content">

          {activePage === 'Payroll Reports' && (
            <PayrollReports
              isMonthFinalized={isMonthFinalized}
              setIsMonthFinalized={setIsMonthFinalized}
            />
          )}

          {activePage === 'PF & ESIC Export' && (
            <PFESICExport />
          )}

          {activePage === 'Analytics' && (
            <Analytics />
          )}

        </div>
      </main>
    </div>
  )
}

function SummaryCard({ title, value, subtitle, icon }) {
  return (
    <div className="summary-card">
      <div className="card-top">
        <span>{title}</span>
        <span className="card-icon">{icon}</span>
      </div>
      <h2>{value}</h2>
      <p>{subtitle}</p>
    </div>
  )
}
function exportCSV(data, filename) {
  if (!data.length) return

  const headers = Object.keys(data[0])

  const csv = [
    headers.join(','),
    ...data.map(row =>
      headers.map(header => `"${String(row[header]).replace(/"/g, '""')}"`).join(',')
    )
  ].join('\n')

  const blob = new Blob([csv], {
    type: 'text/csv;charset=utf-8;'
  })

  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')

  link.href = url
  link.download = filename
  link.click()

  URL.revokeObjectURL(url)
}
function PayrollReports({ isMonthFinalized, setIsMonthFinalized }) {

  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Payroll Reports</h1>
          <p>View and manage employee payroll information.</p>
        </div>
        <button
          className="primary-btn"
          onClick={() => setIsMonthFinalized(true)}
          disabled={isMonthFinalized}
        >
          {isMonthFinalized
            ? '✓ Month Finalized'
            : '🔒 Lock / Finalize Month'}
        </button>
        <button
          className="primary-btn"
          onClick={() => exportCSV(employees, 'payroll-report.csv')}
        >
          ↓ Export Report
        </button>
      </div>

      <div className="filters">
        <select>
          <option>November 2026</option>
          <option>October 2026</option>
        </select>
        <input placeholder="Search employee..." />
      </div>

      <div className="summary-grid">
        <SummaryCard title="Total Employees" value="124" subtitle="Active employees" icon="♙" />
        <SummaryCard title="Gross Salary" value="₹18.5L" subtitle="This month" icon="₹" />
        <SummaryCard title="Total Deductions" value="₹2.4L" subtitle="PF, ESIC & others" icon="↓" />
        <SummaryCard title="Net Salary" value="₹16.1L" subtitle="Payable amount" icon="₹" />
      </div>

      <div className="table-card">
        <div className="table-heading">
          <div>
            <h2>Employee Payroll Details</h2>
            <p>Monthly salary breakdown</p>
          </div>
          <button
            className="secondary-btn"
            onClick={() => exportCSV(employees, 'employee-payroll-details.csv')}
          >
            Export CSV
          </button>
        </div>

        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Employee ID</th>
                <th>Employee Name</th>
                <th>Department</th>
                <th>Basic Salary</th>
                <th>Gross Salary</th>
                <th>PF</th>
                <th>ESIC</th>
                <th>Deductions</th>
                <th>Net Salary</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {employees.map((emp) => (
                <tr key={emp.id}>
                  <td>{emp.id}</td>
                  <td>{emp.name}</td>
                  <td>{emp.department}</td>
                  <td>₹{emp.basic.toLocaleString('en-IN')}</td>
                  <td>₹{emp.gross.toLocaleString('en-IN')}</td>
                  <td>₹1,800</td>
                  <td>₹225</td>
                  <td>₹{emp.deductions.toLocaleString('en-IN')}</td>
                  <td>₹{emp.net.toLocaleString('en-IN')}</td>
                  <td>
                    <span className={`status ${emp.status.toLowerCase()}`}>
                      {emp.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  )
}


function PFESICExport() {
  const [tab, setTab] = useState('PF')
  const [exportHistory, setExportHistory] = useState([])

  const handleExport = (type) => {
    const data = employees.map((emp, index) => {
      if (type === 'PF') {
        return {
          Employee_ID: emp.id,
          Employee_Name: emp.name,
          UAN: `10000000${index + 1}`,
          PF_Wage: emp.basic,
          NCP_Days: emp.ncpDays ?? 0,
          Employee_Contribution: 1800,
          Employer_Contribution: 1800
        }
      }

      return {
        Employee_ID: emp.id,
        Employee_Name: emp.name,
        ESIC_IP_Number: `ESIC00${index + 1}`,
        ESIC_Wage: emp.basic,
        NCP_Days: emp.ncpDays ?? 0,
        Employee_Contribution: 225,
        Employer_Contribution: 975
      }
    })

    exportCSV(data, `${type}_Contribution_Report.csv`)

    setExportHistory(prev => [
      {
        id: Date.now(),
        name: `${type}_Contribution_Report.csv`,
        date: new Date().toLocaleString()
      },
      ...prev
    ])
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <h1>PF & ESIC Export</h1>
          <p>Manage and export statutory contribution reports.</p>
        </div>
      </div>

      <div className="filters">
        <select>
          <option>November 2026</option>
          <option>October 2026</option>
        </select>
      </div>

      <div className="tabs">
        <button
          className={tab === 'PF' ? 'tab active-tab' : 'tab'}
          onClick={() => setTab('PF')}
        >
          PF Export
        </button>

        <button
          className={tab === 'ESIC' ? 'tab active-tab' : 'tab'}
          onClick={() => setTab('ESIC')}
        >
          ESIC Export
        </button>
      </div>

      <div className="table-card">
        <div className="table-heading">
          <div>
            <h2>{tab} Contribution Report</h2>
            <p>Monthly statutory contribution details</p>
          </div>

          <button
            className="primary-btn"
            onClick={() => handleExport(tab)}
          >
            ↓ Download CSV
          </button>
        </div>

        <div className="table-wrapper">
          <table>
            <thead>
              {tab === 'PF' ? (
                <tr>
                  <th>Employee ID</th>
                  <th>Employee Name</th>
                  <th>UAN</th>
                  <th>PF Wage</th>
                  <th>NCP Days</th>
                  <th>Employee Contribution</th>
                  <th>Employer Contribution</th>
                </tr>
              ) : (
                <tr>
                  <th>Employee ID</th>
                  <th>Employee Name</th>
                  <th>ESIC IP Number</th>
                  <th>ESIC Wage</th>
                  <th>NCP Days</th>
                  <th>Employee Contribution</th>
                  <th>Employer Contribution</th>
                </tr>
              )}
            </thead>

            <tbody>
              {employees.map((emp, index) => (
                <tr key={emp.id}>
                  <td>{emp.id}</td>
                  <td>{emp.name}</td>

                  <td>
                    {tab === 'PF'
                      ? `10000000${index + 1}`
                      : `ESIC00${index + 1}`}
                  </td>

                  <td>₹{emp.basic.toLocaleString('en-IN')}</td>

                  <td>{emp.ncpDays ?? 0}</td>

                  <td>
                    ₹{tab === 'PF' ? '1,800' : '225'}
                  </td>

                  <td>
                    ₹{tab === 'PF' ? '1,800' : '975'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="table-card history">
        <h2>Export History</h2>

        {exportHistory.length === 0 ? (
          <p>No export history available.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Report Name</th>
                <th>Download Date</th>
              </tr>
            </thead>

            <tbody>
              {exportHistory.map(item => (
                <tr key={item.id}>
                  <td>{item.name}</td>
                  <td>{item.date}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  )
}


function Analytics() {
  const departments = [
    { name: 'IT', count: 45, percent: 80 },
    { name: 'HR', count: 25, percent: 45 },
    { name: 'Finance', count: 30, percent: 55 },
    { name: 'Sales', count: 24, percent: 40 },
  ]

  const monthlyHistory = [
    { month: 'Jun', salary: 1500000, overtime: 80000, pf: 180000, esic: 45000 },
    { month: 'Jul', salary: 1600000, overtime: 90000, pf: 190000, esic: 48000 },
    { month: 'Aug', salary: 1550000, overtime: 75000, pf: 185000, esic: 46000 },
    { month: 'Sep', salary: 1700000, overtime: 95000, pf: 200000, esic: 50000 },
    { month: 'Oct', salary: 1750000, overtime: 100000, pf: 210000, esic: 52000 },
    { month: 'Nov', salary: 1850000, overtime: 110000, pf: 220000, esic: 55000 },
  ]
  const yearlyHistory = [
    { year: '2022', salary: 12000000, overtime: 600000, pf: 1400000, esic: 350000 },
    { year: '2023', salary: 14500000, overtime: 750000, pf: 1650000, esic: 400000 },
    { year: '2024', salary: 16000000, overtime: 850000, pf: 1800000, esic: 450000 },
    { year: '2025', salary: 19000000, overtime: 1000000, pf: 2100000, esic: 520000 },
    { year: '2026', salary: 21000000, overtime: 1200000, pf: 2400000, esic: 600000 },
  ]
  const [aiSummary, setAiSummary] = useState('')
  const [loading, setLoading] = useState(false)

  const generateSummary = () => {
    setLoading(true)

    setTimeout(() => {
      setAiSummary(
        `Payroll Analysis for November 2026:

1. Total Monthly Salary: ₹18,50,000

2. PF Contribution: ₹2,20,000

3. ESIC Contribution: ₹55,000

4. Overtime Payment: ₹1,10,000

5. Salary Trend: Payroll increased from ₹15,00,000 in June to ₹18,50,000 in November.

Overall: Payroll shows an increasing trend. Review overtime expenses and statutory contributions regularly.`
      )
      setLoading(false)
    }, 1000)
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Analytics Dashboard</h1>
          <p>Understand your organization's payroll performance.</p>
        </div>
        <select>
          <option>November 2026</option>
          <option>October 2026</option>
        </select>
      </div>

      <div className="summary-grid">
        <SummaryCard title="Total Employees" value="124" subtitle="Current workforce" icon="♙" />
        <SummaryCard title="Monthly Payroll" value="₹18.5L" subtitle="Total gross salary" icon="₹" />
        <SummaryCard title="PF Contribution" value="₹2.2L" subtitle="Monthly contribution" icon="▤" />
        <SummaryCard title="ESIC Contribution" value="₹55K" subtitle="Monthly contribution" icon="▥" />
      </div>


      <div className="analytics-grid">

        <div className="table-card">
          <h2>Monthly Salary History</h2>
          <p>Salary changes across previous months</p>

          <div className="bar-chart">
            {monthlyHistory.map((item) => (
              <div className="bar-column" key={item.month}>
                <div
                  className="bar"
                  style={{
                    height: `${(item.salary / 1850000) * 100}%`
                  }}
                  title={`Salary: ₹${item.salary.toLocaleString('en-IN')}`}
                ></div>
                <span>{item.month}</span>
              </div>
            ))}
          </div>
        </div>


        <div className="table-card">
          <h2>Monthly PF Contribution</h2>
          <p>PF contribution changes across months</p>

          <div className="bar-chart">
            {monthlyHistory.map((item) => (
              <div className="bar-column" key={item.month}>
                <div
                  className="bar"
                  style={{
                    height: `${(item.pf / 220000) * 100}%`
                  }}
                  title={`PF: ₹${item.pf.toLocaleString('en-IN')}`}
                ></div>
                <span>{item.month}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="table-card">
          <h2>Monthly ESIC Contribution</h2>
          <p>ESIC contribution changes across months</p>

          <div className="bar-chart">
            {monthlyHistory.map((item) => (
              <div className="bar-column" key={item.month}>
                <div
                  className="bar"
                  style={{
                    height: `${(item.esic / 55000) * 100}%`
                  }}
                  title={`ESIC: ₹${item.esic.toLocaleString('en-IN')}`}
                ></div>
                <span>{item.month}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="table-card">
          <h2>Monthly Overtime Trend</h2>
          <p>Overtime payments across previous months</p>

          <div className="bar-chart">
            {monthlyHistory.map((item) => (
              <div className="bar-column" key={item.month}>
                <div
                  className="bar"
                  style={{
                    height: `${(item.overtime / 110000) * 100}%`
                  }}
                  title={`Overtime: ₹${item.overtime.toLocaleString('en-IN')}`}
                ></div>
                <span>{item.month}</span>
              </div>
            ))}
          </div>
        </div>

      </div>
      <div className="table-card" style={{ marginBottom: '20px' }}>
        <h2>✨ Groq AI Payroll Summary</h2>
        <p>AI-powered analysis of monthly payroll performance</p>

        <button onClick={generateSummary} disabled={loading}>
          {loading ? 'Analyzing...' : 'Generate AI Summary'}
        </button>

        {aiSummary && (
          <div style={{
            marginTop: '20px',
            padding: '15px',
            background: '#f4f6fa',
            borderRadius: '10px',
            whiteSpace: 'pre-line',
            lineHeight: '1.8'
          }}>
            {aiSummary}
          </div>
        )}
      </div>
      <div className="table-card" style={{ marginBottom: '20px' }}>
        <h2>Year-wise Payroll History</h2>
        <p>Annual salary trends from 2022 to 2026</p>

        <div className="bar-chart">
          {yearlyHistory.map((item) => (
            <div className="bar-column" key={item.year}>
              <div
                className="bar"
                style={{
                  height: `${(item.salary / 21000000) * 100}%`
                }}
                title={`Salary: ₹${item.salary.toLocaleString('en-IN')}`}
              ></div>
              <span>{item.year}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="analytics-grid">


        {/* Year-wise PF */}
        <div className="table-card">
          <h2>Year-wise PF Contribution</h2>
          <p>Annual PF contribution changes</p>

          <div className="bar-chart">
            {yearlyHistory.map((item) => (
              <div className="bar-column" key={item.year}>
                <div
                  className="bar"
                  style={{
                    height: `${(item.pf / 2400000) * 100}%`
                  }}
                  title={`PF: ₹${item.pf.toLocaleString('en-IN')}`}
                ></div>
                <span>{item.year}</span>
              </div>
            ))}
          </div>
        </div>


        {/* Year-wise Overtime */}
        <div className="table-card">
          <h2>Year-wise Overtime Trend</h2>
          <p>Annual overtime payment changes</p>

          <div className="bar-chart">
            {yearlyHistory.map((item) => (
              <div className="bar-column" key={item.year}>
                <div
                  className="bar"
                  style={{
                    height: `${(item.overtime / 1200000) * 100}%`
                  }}
                  title={`Overtime: ₹${item.overtime.toLocaleString('en-IN')}`}
                ></div>
                <span>{item.year}</span>
              </div>
            ))}
          </div>
        </div>


        {/* Year-wise ESIC */}
        <div className="table-card">
          <h2>Year-wise ESIC Contribution</h2>
          <p>Annual ESIC contribution changes</p>

          <div className="bar-chart">
            {yearlyHistory.map((item) => (
              <div className="bar-column" key={item.year}>
                <div
                  className="bar"
                  style={{
                    height: `${(item.esic / 600000) * 100}%`
                  }}
                  title={`ESIC: ₹${item.esic.toLocaleString('en-IN')}`}
                ></div>
                <span>{item.year}</span>
              </div>
            ))}
          </div>
        </div>

      </div>

      <div className="table-card">
        <h2>Department Summary</h2>
        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Department</th>
                <th>Employees</th>
                <th>Payroll Share</th>
              </tr>
            </thead>
            <tbody>
              {departments.map((dept) => (
                <tr key={dept.name}>
                  <td>{dept.name}</td>
                  <td>{dept.count}</td>
                  <td>{dept.percent}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  )
}

export default App