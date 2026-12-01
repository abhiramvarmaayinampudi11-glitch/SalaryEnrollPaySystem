
import { useState } from 'react'

function MonthlyPayroll({ employees = [] }) {
    const [payrollMonth, setPayrollMonth] = useState('')
    const [employeeId, setEmployeeId] = useState('')
    const [workingDays, setWorkingDays] = useState('')
    const [ncpDays, setNcpDays] = useState('')
    const [basicSalary, setBasicSalary] = useState('')
    const [overtime, setOvertime] = useState('')
    const [advance, setAdvance] = useState('')
    const [pfWage, setPfWage] = useState('')
    const [esicWage, setEsicWage] = useState('')

    const selectedEmployee = employees.find(
        (employee) => employee.employeeId === employeeId
    )

    // Calculate total days in the selected month
    const totalMonthDays = payrollMonth
        ? new Date(
            Number(payrollMonth.split('-')[0]),
            Number(payrollMonth.split('-')[1]),
            0
        ).getDate()
        : 0

    const handleEmployeeChange = (e) => {
        const selectedId = e.target.value
        setEmployeeId(selectedId)

        const employee = employees.find(
            (item) => item.employeeId === selectedId
        )

        if (employee) {
            setBasicSalary(employee.basicSalary ?? '')
        } else {
            setBasicSalary('')
        }
    }

    const handleSubmit = (e) => {
        e.preventDefault()

        const working = Number(workingDays)
        const ncp = Number(ncpDays)

        if (working + ncp > totalMonthDays) {
            alert(
                `Working Days and NCP Days combined cannot exceed ${totalMonthDays} days.`
            )
            return
        }

        const amountFields = [
            basicSalary,
            overtime,
            advance,
            pfWage,
            esicWage
        ]

        if (amountFields.some((value) => value !== '' && Number(value) < 0)) {
            alert('Salary and wage amounts cannot be negative.')
            return
        }

        alert(
            'Validation successful! Actual payroll calculations and saving will be connected through the backend API.'
        )
    }

    return (
        <div className="add-employee-page">
            <div className="employee-heading">
                <div>
                    <h1>Monthly Payroll</h1>
                    <p>Enter monthly employee attendance and salary details.</p>
                </div>
            </div>

            <form className="form-panel" onSubmit={handleSubmit}>
                <h2>Payroll Entry Details</h2>

                <div className="form-grid">
                    <div>
                        <label>Payroll Month</label>
                        <input
                            type="month"
                            value={payrollMonth}
                            onChange={(e) => setPayrollMonth(e.target.value)}
                            required
                        />
                        {totalMonthDays > 0 && (
                            <small>Total days in selected month: {totalMonthDays}</small>
                        )}
                    </div>

                    <div>
                        <label>Select Employee</label>
                        <select
                            value={employeeId}
                            onChange={handleEmployeeChange}
                            required
                        >
                            <option value="">Choose an employee</option>

                            {employees.map((employee) => (
                                <option
                                    key={employee.employeeId}
                                    value={employee.employeeId}
                                >
                                    {employee.employeeId} - {employee.fullName}
                                </option>
                            ))}
                        </select>

                        {employees.length === 0 && (
                            <small>Add an employee in Employee Master first.</small>
                        )}
                    </div>

                    {selectedEmployee && (
                        <>
                            <div>
                                <label>Employee Name</label>
                                <input
                                    value={selectedEmployee.fullName || ''}
                                    readOnly
                                />
                            </div>

                            <div>
                                <label>Department</label>
                                <input
                                    value={selectedEmployee.department || ''}
                                    readOnly
                                />
                            </div>
                        </>
                    )}

                    <div>
                        <label>Working Days</label>
                        <input
                            type="number"
                            min="0"
                            max={totalMonthDays || undefined}
                            step="1"
                            value={workingDays}
                            onChange={(e) => setWorkingDays(e.target.value)}
                            required
                        />
                    </div>

                    <div>
                        <label>NCP Days</label>
                        <input
                            type="number"
                            min="0"
                            max={totalMonthDays || undefined}
                            step="1"
                            value={ncpDays}
                            onChange={(e) => setNcpDays(e.target.value)}
                            required
                        />
                    </div>

                    <div>
                        <label>Basic Salary (₹)</label>
                        <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={basicSalary}
                            onChange={(e) => setBasicSalary(e.target.value)}
                            required
                        />
                    </div>

                    <div>
                        <label>Overtime Amount (₹)</label>
                        <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={overtime}
                            onChange={(e) => setOvertime(e.target.value)}
                        />
                    </div>

                    <div>
                        <label>Salary Advance (₹)</label>
                        <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={advance}
                            onChange={(e) => setAdvance(e.target.value)}
                        />
                    </div>

                    <div>
                        <label>PF Wage (₹)</label>
                        <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={pfWage}
                            onChange={(e) => setPfWage(e.target.value)}
                        />
                    </div>

                    <div>
                        <label>ESIC Wage (₹)</label>
                        <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={esicWage}
                            onChange={(e) => setEsicWage(e.target.value)}
                        />
                    </div>
                </div>

                <div className="form-actions">
                    <button type="submit">Save Payroll Entry</button>
                </div>

                <p className="form-note">
                    Employee details are selected from Employee Master.
                    Actual payroll calculations and permanent saving require backend integration.
                </p>
            </form>
        </div>
    )
}

export default MonthlyPayroll
