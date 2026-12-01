
import { useState } from 'react'

function EmployeeMaster({ employees = [], onAdd, onView, onDelete }) {
    const [searchText, setSearchText] = useState('')
    const [departmentFilter, setDepartmentFilter] = useState('All')

    const departments = [
        ...new Set(employees.map((employee) => employee.department).filter(Boolean))
    ]

    const filteredEmployees = employees.filter((employee) => {
        const search = searchText.toLowerCase()

        const matchesSearch =
            (employee.employeeId || '').toLowerCase().includes(search) ||
            (employee.fullName || '').toLowerCase().includes(search)

        const matchesDepartment =
            departmentFilter === 'All' ||
            employee.department === departmentFilter

        return matchesSearch && matchesDepartment
    })

    return (
        <div className="employee-page">
            <div className="employee-heading">
                <div>
                    <h1>Employee Master</h1>
                    <p>Manage and maintain employee records.</p>
                </div>

                <button type="button" onClick={onAdd}>
                    + Add Employee
                </button>
            </div>

            <div className="employee-panel">
                <div className="employee-toolbar">
                    <h2>Employee Directory</h2>
                </div>

                <div className="form-grid">
                    <div>
                        <label>Search Employee</label>
                        <input
                            type="text"
                            placeholder="Search by Employee ID or Name"
                            value={searchText}
                            onChange={(e) => setSearchText(e.target.value)}
                        />
                    </div>

                    <div>
                        <label>Filter by Department</label>
                        <select
                            value={departmentFilter}
                            onChange={(e) => setDepartmentFilter(e.target.value)}
                        >
                            <option value="All">All Departments</option>
                            {departments.map((department) => (
                                <option key={department} value={department}>
                                    {department}
                                </option>
                            ))}
                        </select>
                    </div>
                </div>

                <div className="employee-table">
                    <table>
                        <thead>
                            <tr>
                                <th>Employee ID</th>
                                <th>Employee Name</th>
                                <th>Department</th>
                                <th>Designation</th>
                                <th>Status</th>
                                <th>Action</th>
                            </tr>
                        </thead>

                        <tbody>
                            {filteredEmployees.length > 0 ? (
                                filteredEmployees.map((employee, index) => (
                                    <tr key={employee.employeeId || index}>
                                        <td>{employee.employeeId}</td>
                                        <td>{employee.fullName}</td>
                                        <td>{employee.department}</td>
                                        <td>{employee.designation}</td>
                                        <td>
                                            {employee.exitDate ? 'Exited' : 'Active'}
                                        </td>
                                        <td>
                                            <div className="employee-actions">
                                                <button
                                                    type="button"
                                                    className="secondary-btn"
                                                    onClick={() => onView(employee)}
                                                >
                                                    View
                                                </button>

                                                <button
                                                    type="button"
                                                    className="delete-btn"
                                                    onClick={() => onDelete(employee)}
                                                >
                                                    Delete
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                ))
                            ) : (
                                <tr>
                                    <td colSpan="6" className="empty-message">
                                        {employees.length === 0
                                            ? 'No employee records available.'
                                            : 'No matching employees found.'}
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>

                <p className="employee-note">
                    Showing {filteredEmployees.length} of {employees.length} employees
                </p>
            </div>
        </div>
    )
}

export default EmployeeMaster
