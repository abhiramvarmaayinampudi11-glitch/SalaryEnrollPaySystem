
import { useState } from 'react'
import './App.css'
import EmployeeMaster from './EmployeeMaster'
import AddEmployee from './AddEmployee'
import EmployeeProfile from './EmployeeProfile'
import StatutoryRules from './StatutoryRules'
import MonthlyPayroll from './MonthlyPayroll'

function App() {
  const [currentPage, setCurrentPage] = useState('Dashboard')
  const [employees, setEmployees] = useState([])
  const [selectedEmployee, setSelectedEmployee] = useState(null)

  const handleAddEmployee = (employee) => {
    const alreadyExists = employees.some(
      (item) =>
        item.employeeId.trim().toLowerCase() ===
        employee.employeeId.trim().toLowerCase()
    )

    if (alreadyExists) {
      alert('This Employee ID already exists. Please use a different ID.')
      return
    }

    setEmployees((previous) => [...previous, employee])
    setCurrentPage('Employee Master')
  }

  const handleViewEmployee = (employee) => {
    setSelectedEmployee(employee)
    setCurrentPage('Employee Profile')
  }

  const handleUpdateEmployee = (updatedEmployee) => {
    setEmployees((previous) =>
      previous.map((employee) =>
        employee.employeeId === selectedEmployee.employeeId
          ? updatedEmployee
          : employee
      )
    )

    setSelectedEmployee(updatedEmployee)
    setCurrentPage('Employee Profile')
  }

  const handleDeleteEmployee = (employee) => {
    const confirmDelete = window.confirm(
      `Are you sure you want to delete ${employee.fullName}?`
    )

    if (!confirmDelete) return

    setEmployees((previous) =>
      previous.filter(
        (item) => item.employeeId !== employee.employeeId
      )
    )

    if (selectedEmployee?.employeeId === employee.employeeId) {
      setSelectedEmployee(null)
    }

    alert('Employee removed from the current application list.')
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <h2>Salary<span>Enroll</span></h2>
        <p className="brand-subtitle">PAYROLL MANAGEMENT</p>

        <nav>
          <p className="menu-label">MAIN MENU</p>

          <a href="#" onClick={(e) => {
            e.preventDefault()
            setCurrentPage('Dashboard')
          }}>▦ Dashboard</a>

          <a href="#" onClick={(e) => {
            e.preventDefault()
            setCurrentPage('Employee Master')
          }}>♙ Employee Master</a>

          <a href="#" onClick={(e) => {
            e.preventDefault()
            setCurrentPage('Statutory Rules')
          }}>⚙ Statutory Rules</a>

          <a href="#" onClick={(e) => {
            e.preventDefault()
            setCurrentPage('Monthly Payroll')
          }}>▤ Monthly Payroll</a>

          <a href="#">▧ Payroll Reports</a>
          <a href="#">▥ Analytics</a>

          <p className="menu-label">PREFERENCES</p>
          <a href="#">⚙ Settings</a>
        </nav>

        <div className="sidebar-bottom">
          <div className="avatar">JS</div>
          <div>
            <strong>Admin User</strong>
            <small>Administrator</small>
          </div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <span>Payroll Management System</span>
          <span className="admin-label">● Admin</span>
        </header>

        <section className="content">
          {currentPage === 'Dashboard' && (
            <>
              <div className="welcome">
                <div>
                  <h1>Dashboard</h1>
                  <p>Welcome back! Here's your payroll overview.</p>
                </div>
                <button onClick={() => setCurrentPage('Add Employee')}>
                  + Add Employee
                </button>
              </div>

              <div className="stats">
                <div className="stat-card">
                  <p>Total Employees</p>
                  <h2>{employees.length}</h2>
                  <small>Employee records</small>
                </div>
                <div className="stat-card">
                  <p>Monthly Payroll</p>
                  <h2>--</h2>
                  <small>Current month</small>
                </div>
                <div className="stat-card">
                  <p>PF Contribution</p>
                  <h2>--</h2>
                  <small>EPF and EPS</small>
                </div>
                <div className="stat-card">
                  <p>ESIC Contribution</p>
                  <h2>--</h2>
                  <small>Monthly contribution</small>
                </div>
              </div>

              <div className="panel">
                <h2>Quick Access</h2>
                <p>Select a module to manage your payroll activities.</p>
                <div className="quick-links">
                  <div onClick={() => setCurrentPage('Employee Master')}>
                    ♙ <strong>Employee Master</strong>
                    <small>Manage employee records</small>
                  </div>
                  <div onClick={() => setCurrentPage('Statutory Rules')}>
                    ⚙ <strong>Statutory Rules</strong>
                    <small>View contribution rules</small>
                  </div>
                  <div onClick={() => setCurrentPage('Monthly Payroll')}>
                    ▤ <strong>Monthly Payroll</strong>
                    <small>Process monthly salary</small>
                  </div>
                </div>
              </div>
            </>
          )}

          {currentPage === 'Employee Master' && (
            <EmployeeMaster
              employees={employees}
              onAdd={() => setCurrentPage('Add Employee')}
              onView={handleViewEmployee}
              onDelete={handleDeleteEmployee}
            />
          )}

          {currentPage === 'Add Employee' && (
            <AddEmployee
              onBack={() => setCurrentPage('Employee Master')}
              onSave={handleAddEmployee}
            />
          )}

          {currentPage === 'Employee Profile' && selectedEmployee && (
            <EmployeeProfile
              employee={selectedEmployee}
              onBack={() => setCurrentPage('Employee Master')}
              onSave={handleUpdateEmployee}
            />
          )}

          {currentPage === 'Statutory Rules' && <StatutoryRules />}

          {currentPage === 'Monthly Payroll' && (
            <MonthlyPayroll employees={employees} />
          )}
        </section>
      </main>
    </div>
  )
}

export default App
